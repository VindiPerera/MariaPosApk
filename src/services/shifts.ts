import { randomUUID } from 'expo-crypto';
import type { Database } from '@/db/database';
import type { SqlDriver } from '@/db/types';
import { logAction } from './audit';
import { can, type Actor } from './permissions';
import { utcNow } from './time';

export interface Shift { id: number; start_time: string; start_amount: number }

export const getOpenShift = (db: Pick<SqlDriver, 'get'>, userId: number) =>
  db.get<Shift>(
    "SELECT id, start_time, start_amount FROM shifts WHERE user_id = ? AND status = 'open' AND deleted = 0 ORDER BY id DESC LIMIT 1",
    [userId],
  );

/** Every sale and kitchen ticket belongs to the shift of the person who made it. */
export async function requireShift(db: Pick<SqlDriver, 'get'>, userId: number): Promise<Shift> {
  const shift = await getOpenShift(db, userId);
  if (!shift) throw new Error('Start your shift first.');
  return shift;
}

export async function startShift(db: Database, actor: Actor, startAmount: number): Promise<void> {
  if (!(startAmount >= 0)) throw new Error('Enter the cash in the drawer.');
  await db.write(async (tx) => {
    if (await getOpenShift(tx, actor.id)) throw new Error('Your shift is already open.');
    const { lastInsertRowId } = await tx.run(
      `INSERT INTO shifts (user_id, start_time, start_amount, status, uuid, updated_at)
       VALUES (?, datetime('now', 'localtime'), ?, 'open', ?, ?)`,
      [actor.id, startAmount, randomUUID(), utcNow()],
    );
    await logAction(tx, actor, 'SHIFT_START', { type: 'shift', id: lastInsertRowId, details: `Cash ${startAmount}` });
  });
}

export type CashDirection = 'Cash In' | 'Cash Out';
export interface TillEntry { id: number; transaction_type: CashDirection; note: string; amount: number; created_at: string }

export interface ShiftSummary {
  id: number;
  cashier: string;
  start_time: string;
  end_time: string | null;
  notes: string;
  start_amount: number;
  cash_in: number;
  cash_out: number;
  bills: number;
  /** Sales by how they were paid. Credit is not money received yet. */
  cash: number;
  card: number;
  bank_transfer: number;
  cheque: number;
  credit: number;
  sales: number;
  /** Table Bill and Counter Bill: taken from customers, but not in `sales`. `extras_cash` is the part in the drawer. */
  extras: number;
  extras_cash: number;
  /** Value of everything returned, however it was paid back. */
  returns: number;
  cash_refunds: number;
  net_sales: number;
  expected_cash: number;
  /** Cash counted at the end; null while the shift is open. */
  counted: number | null;
  /** Counted minus expected: below 0 is short. */
  difference: number | null;
}

const money = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;

export async function getShiftSummary(db: Pick<SqlDriver, 'get'>, shiftId: number): Promise<ShiftSummary> {
  const row = await db.get<Omit<ShiftSummary, 'net_sales' | 'expected_cash' | 'difference'>>(
    `WITH paid AS (
       SELECT p.payment_method AS method, p.amount FROM sale_payments p JOIN sales s ON s.id = p.sale_id
         WHERE s.shift_id = ?1 AND s.deleted = 0
       UNION ALL SELECT payment_method, amount FROM credit_payments WHERE shift_id = ?1
       UNION ALL SELECT exchange_payment_method, exchange_balance_due FROM sales_returns
         WHERE shift_id = ?1 AND return_type = 'replacement' AND deleted = 0)
     SELECT h.id, COALESCE(NULLIF(u.full_name, ''), u.username, '') AS cashier, h.start_time, h.end_time,
       COALESCE(h.notes, '') AS notes, h.start_amount, h.end_amount AS counted,
       (SELECT COALESCE(SUM(amount), 0) FROM till_transactions WHERE shift_id = h.id AND deleted = 0 AND transaction_type = 'Cash In') AS cash_in,
       (SELECT COALESCE(SUM(amount), 0) FROM till_transactions WHERE shift_id = h.id AND deleted = 0 AND transaction_type = 'Cash Out') AS cash_out,
       (SELECT COUNT(*) FROM sales WHERE shift_id = h.id AND deleted = 0) AS bills,
       (SELECT COALESCE(SUM(total_amount), 0) FROM sales WHERE shift_id = h.id AND deleted = 0) AS sales,
       (SELECT COALESCE(SUM(COALESCE(packing_charge_amount, 0) + COALESCE(others_charge_amount, 0)), 0) FROM sales WHERE shift_id = h.id AND deleted = 0) AS extras,
       (SELECT COALESCE(SUM(COALESCE(extras_cash_amount, 0)), 0) FROM sales WHERE shift_id = h.id AND deleted = 0) AS extras_cash,
       ${['cash', 'card', 'bank_transfer', 'cheque', 'credit'].map((m) => `(SELECT COALESCE(SUM(amount), 0) FROM paid WHERE method = '${m}') AS ${m}`).join(', ')},
       (SELECT COALESCE(SUM(total_refund_amount), 0) FROM sales_returns WHERE shift_id = h.id AND deleted = 0 AND return_type = 'cash') AS returns,
       (SELECT COALESCE(SUM(COALESCE(cash_refund_amount, total_refund_amount)), 0) FROM sales_returns
         WHERE shift_id = h.id AND deleted = 0 AND return_type = 'cash') AS cash_refunds
     FROM shifts h LEFT JOIN users u ON u.id = h.user_id WHERE h.id = ?1`,
    [shiftId],
  );
  if (!row) throw new Error('This shift does not exist.');
  const expected = money(row.start_amount + row.cash_in - row.cash_out + row.cash + row.extras_cash - row.cash_refunds);
  return {
    ...row, net_sales: money(row.sales - row.returns), expected_cash: expected,
    difference: row.counted === null ? null : money(row.counted - expected),
  };
}

/** Closes the person's own shift. Orders still open on tables stay there for the next shift. */
export async function closeShift(db: Database, actor: Actor, counted: number, notes: string): Promise<number> {
  if (!(counted >= 0)) throw new Error('Enter the cash you counted.');
  return db.write(async (tx) => {
    const shift = await requireShift(tx, actor.id);
    const summary = await getShiftSummary(tx, shift.id);
    await tx.run(
      `UPDATE shifts SET end_time = datetime('now', 'localtime'), end_amount = ?, total_sales = ?, notes = ?, status = 'closed',
         updated_at = ? WHERE id = ?`,
      [counted, summary.net_sales, notes.trim(), utcNow(), shift.id],
    );
    await logAction(tx, actor, 'SHIFT_END', {
      type: 'shift', id: shift.id,
      details: `Expected ${summary.expected_cash}, counted ${counted}, difference ${money(counted - summary.expected_cash)}`,
    });
    return shift.id;
  });
}

export const addTillEntry = (db: Database, actor: Actor, type: CashDirection, amount: number, note: string): Promise<void> =>
  db.write((tx) => addTillEntryIn(tx, actor, type, amount, note));

/** The same, as part of a bigger step such as paying a supplier. */
export async function addTillEntryIn(tx: SqlDriver, actor: Actor, type: CashDirection, amount: number, note: string): Promise<void> {
  if (!(amount > 0)) throw new Error('Enter an amount greater than 0.');
  if (!note.trim()) throw new Error('Enter what the cash is for.');
  const shift = await requireShift(tx, actor.id);
  if (type === 'Cash Out' && amount > (await getShiftSummary(tx, shift.id)).expected_cash) {
    throw new Error('There is not that much cash in the drawer.');
  }
  await tx.run(
    'INSERT INTO till_transactions (shift_id, user_id, transaction_type, note, amount, uuid, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [shift.id, actor.id, type, note.trim(), amount, randomUUID(), utcNow()],
  );
  await logAction(tx, actor, type === 'Cash In' ? 'TILL_CASH_IN' : 'TILL_CASH_OUT', { type: 'shift', id: shift.id, details: `${amount}: ${note.trim()}` });
}

export const listTillEntries = (db: Database, shiftId: number) =>
  db.all<TillEntry>(
    `SELECT id, transaction_type, note, amount, created_at FROM till_transactions
     WHERE shift_id = ? AND deleted = 0 ORDER BY id DESC`, [shiftId],
  );

export interface ShiftRow { id: number; cashier: string; start_time: string; end_time: string | null; total_sales: number }

/** Everyone's shifts for people who may see reports, otherwise only their own. As on the desktop, a sales limit changes nothing here. */
export const listShifts = (db: Database, actor: Actor, limit = 50) =>
  db.all<ShiftRow>(
    `SELECT s.id, COALESCE(NULLIF(u.full_name, ''), u.username, '') AS cashier, s.start_time, s.end_time, COALESCE(s.total_sales, 0) AS total_sales
     FROM shifts s LEFT JOIN users u ON u.id = s.user_id
     WHERE s.deleted = 0 AND (?1 IS NULL OR s.user_id = ?1) ORDER BY s.id DESC LIMIT ?2`,
    [can(actor, 'can_view_reports') ? null : actor.id, limit],
  );
