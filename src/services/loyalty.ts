import type { Database } from '@/db/database';
import type { SqlDriver } from '@/db/types';
import { logAction } from './audit';
import type { Amount } from './cart';
import type { Actor } from './permissions';
import type { Settings } from './settings';
import { isDay, toMoney } from './settlement';

type Rates = Pick<Settings, 'loyalty_enabled' | 'loyalty_earn_rate' | 'loyalty_redeem_rate'>;

/** Money taken off for points. `loyalty_redeem_rate` points are worth 1. */
export const pointsValue = (points: number, settings: Rates) =>
  (settings.loyalty_enabled === '1' && points > 0 ? toMoney(points / (Number(settings.loyalty_redeem_rate) || 100)) : 0);

export async function getPoints(db: Pick<SqlDriver, 'get'>, customerId: number): Promise<number> {
  return (await db.get<{ n: number }>('SELECT points_balance AS n FROM loyalty_accounts WHERE customer_id = ?', [customerId]))?.n ?? 0;
}

async function move(tx: SqlDriver, customerId: number, saleId: number, type: 'earn' | 'redeem' | 'adjustment', points: number, note: string) {
  if (!points) return;
  await tx.run('INSERT OR IGNORE INTO loyalty_accounts (customer_id) VALUES (?)', [customerId]);
  await tx.run(
    `UPDATE loyalty_accounts SET points_balance = ROUND(points_balance + ?1, 2),
       total_earned = ROUND(total_earned + CASE WHEN ?2 = 'earn' THEN ?1 ELSE 0 END, 2),
       total_redeemed = ROUND(total_redeemed - CASE WHEN ?2 = 'redeem' THEN ?1 ELSE 0 END, 2),
       updated_at = datetime('now', 'localtime') WHERE customer_id = ?3`,
    [points, type, customerId],
  );
  await tx.run('INSERT INTO loyalty_transactions (customer_id, sale_id, type, points, note) VALUES (?, ?, ?, ?, ?)', [customerId, saleId, type, points, note]);
}

/** Takes the used points and adds the earned ones. Credit sales earn nothing, as on the desktop. */
export async function applyPoints(
  tx: SqlDriver, settings: Rates, sale: { id: number; invoice: string; customerId: number; total: number; isCredit: boolean }, used: number,
) {
  if (settings.loyalty_enabled !== '1') return;
  if (used > 0) {
    const balance = await getPoints(tx, sale.customerId);
    if (used > balance) throw new Error(`The customer has only ${balance} points.`);
    await move(tx, sale.customerId, sale.id, 'redeem', -used, `Used on bill ${sale.invoice}`);
  }
  if (!sale.isCredit) await move(tx, sale.customerId, sale.id, 'earn', toMoney(sale.total * (Number(settings.loyalty_earn_rate) || 0)), `Bill ${sale.invoice}`);
}

/** Takes back the points earned on returned goods. A reverted bill also gives back the points that were used. */
export async function reversePoints(tx: SqlDriver, saleId: number, share: number, whole: boolean) {
  const rows = await tx.all<{ customer_id: number; type: 'earn' | 'redeem'; points: number }>(
    "SELECT customer_id, type, points FROM loyalty_transactions WHERE sale_id = ? AND type IN ('earn', 'redeem')", [saleId],
  );
  for (const row of rows) {
    if (row.type === 'earn') await move(tx, row.customer_id, saleId, 'adjustment', -toMoney(row.points * share), 'Goods returned');
    else if (whole) await move(tx, row.customer_id, saleId, 'adjustment', -row.points, 'Bill reverted');
  }
}

export interface PromoCode {
  id: number;
  code: string;
  discount_type: 'pct' | 'flat';
  discount_value: number;
  /** 0 means no limit. */
  usage_limit: number;
  usage_count: number;
  valid_from: string;
  valid_to: string;
}

export const listPromoCodes = (db: Database) => db.all<PromoCode>('SELECT * FROM promo_codes WHERE is_active = 1 ORDER BY id DESC');

const requireAdmin = (actor: Actor) => { if (actor.role !== 'admin') throw new Error('Only an admin can change promo codes.'); };

export async function addPromoCode(db: Database, actor: Actor, input: Omit<PromoCode, 'id' | 'usage_count'>): Promise<void> {
  requireAdmin(actor);
  const code = input.code.trim().toUpperCase();
  if (!code) throw new Error('Enter the code.');
  if (!(input.discount_value > 0)) throw new Error('Enter a discount greater than 0.');
  if (input.discount_type === 'pct' && input.discount_value > 100) throw new Error('The discount cannot be more than 100%.');
  if (!Number.isInteger(input.usage_limit) || input.usage_limit < 0) throw new Error('The limit must be a whole number.');
  for (const day of [input.valid_from, input.valid_to]) if (day && !isDay(day)) throw new Error('Enter dates as YYYY-MM-DD.');
  if (input.valid_from && input.valid_to && input.valid_from > input.valid_to) throw new Error('The last day is before the first day.');
  await db.write(async (tx) => {
    const old = await tx.get<{ is_active: number }>('SELECT is_active FROM promo_codes WHERE code = ?', [code]);
    if (old?.is_active) throw new Error('That code already exists.');
    // The code column is unique, so a deleted code is started again instead of added
    if (old) await tx.run('DELETE FROM promo_codes WHERE code = ?', [code]);
    await tx.run(
      'INSERT INTO promo_codes (code, discount_type, discount_value, usage_limit, valid_from, valid_to) VALUES (?, ?, ?, ?, ?, ?)',
      [code, input.discount_type, input.discount_value, input.usage_limit, input.valid_from, input.valid_to],
    );
    await logAction(tx, actor, 'PROMO_ADD', { type: 'promo', id: code });
  });
}

export async function deletePromoCode(db: Database, actor: Actor, id: number): Promise<void> {
  requireAdmin(actor);
  await db.write(async (tx) => {
    await tx.run('UPDATE promo_codes SET is_active = 0 WHERE id = ?', [id]);
    await logAction(tx, actor, 'PROMO_DELETE', { type: 'promo', id });
  });
}

const USABLE = `is_active = 1 AND (usage_limit = 0 OR usage_count < usage_limit)
  AND (COALESCE(valid_from, '') = '' OR valid_from <= date('now', 'localtime'))
  AND (COALESCE(valid_to, '') = '' OR valid_to >= date('now', 'localtime'))`;
const UNUSABLE = 'This promo code is wrong, expired or used up.';

export async function findPromo(db: Pick<SqlDriver, 'get'>, code: string): Promise<Amount & { id: number }> {
  const row = await db.get<{ id: number; type: Amount['type']; value: number }>(
    `SELECT id, discount_type AS type, discount_value AS value FROM promo_codes WHERE code = ? AND ${USABLE}`, [code.trim().toUpperCase()],
  );
  if (!row) throw new Error(UNUSABLE);
  return row;
}

/** Counts one use. Checked again here, so the limit holds. */
export async function countPromoUse(tx: SqlDriver, id: number) {
  const { changes } = await tx.run(`UPDATE promo_codes SET usage_count = usage_count + 1 WHERE id = ? AND ${USABLE}`, [id]);
  if (!changes) throw new Error(UNUSABLE);
}
