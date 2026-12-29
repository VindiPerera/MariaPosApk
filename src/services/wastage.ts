import type { Database } from '@/db/database';
import type { SqlDriver } from '@/db/types';
import { logAction } from './audit';
import { formatQuantity } from './numbers';
import type { Actor } from './permissions';
import { changeStock, requireInventory, requireWholeQuantity, type Allocation } from './stock';

/** Reason shown to staff → type kept in stock_history, as on the desktop. */
export const WASTAGE_REASONS = {
  Damaged: 'damage',
  Expired: 'wastage',
  Spoiled: 'wastage',
  'Cooking mistake': 'wastage',
  'Spilled / Dropped': 'wastage',
  'Theft / Missing': 'theft',
  Other: 'wastage',
} as const;
export type WastageReason = keyof typeof WASTAGE_REASONS;

export interface WastageInput {
  productId: number;
  quantity: number;
  reason: WastageReason;
  notes: string;
}

export interface WastageRow {
  id: number;
  created_at: string;
  product_id: number;
  product_name: string;
  quantity: number;
  reason: WastageReason;
  notes: string;
  cost: number;
  username: string | null;
}

const SELECT = `
  SELECT w.id, w.created_at, w.product_id, p.name AS product_name, w.quantity, w.reason,
         COALESCE(w.notes, '') AS notes, w.quantity * w.unit_cost AS cost, u.username
  FROM wastage_records w JOIN products p ON p.id = w.product_id LEFT JOIN users u ON u.id = w.user_id
  WHERE w.deleted = 0`;

export const listWastage = (db: Database, limit = 200) =>
  db.all<WastageRow>(`${SELECT} ORDER BY w.id DESC LIMIT ?`, [limit]);

export const getWastage = (db: Database, id: number) => db.get<WastageRow>(`${SELECT} AND w.id = ?`, [id]);

/** Records waste and takes it out of stock. With `id`, first puts the old quantity back. */
export async function saveWastage(db: Database, actor: Actor, input: WastageInput, id?: number): Promise<void> {
  requireInventory(actor);
  if (!(input.reason in WASTAGE_REASONS)) throw new Error('Choose a reason.');
  if (input.quantity <= 0) throw new Error('Enter a quantity greater than 0.');
  const notes = input.notes.trim();
  await db.write(async (tx) => {
    await requireWholeQuantity(tx, input.productId, input.quantity);
    if (id) await putBack(tx, actor, id, 'edited');
    const { unitCost, allocations } = await changeStock(tx, {
      productId: input.productId, quantity: -input.quantity, type: WASTAGE_REASONS[input.reason],
      reason: notes ? `${input.reason}: ${notes}` : input.reason, userId: actor.id,
    });
    const values = [input.productId, input.quantity, input.reason, notes, unitCost, JSON.stringify(allocations)];
    if (id) {
      await tx.run(
        `UPDATE wastage_records SET product_id = ?, quantity = ?, reason = ?, notes = ?, unit_cost = ?,
           batch_allocations = ? WHERE id = ?`, [...values, id],
      );
    } else {
      await tx.run(
        `INSERT INTO wastage_records (product_id, quantity, reason, notes, unit_cost, batch_allocations, user_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now','localtime'))`, [...values, actor.id],
      );
    }
    await logAction(tx, actor, id ? 'WASTAGE_EDIT' : 'WASTAGE_ADD', {
      type: 'product', id: input.productId, details: `${formatQuantity(input.quantity)}, ${input.reason}`,
    });
  });
}

export async function deleteWastage(db: Database, actor: Actor, id: number): Promise<void> {
  requireInventory(actor);
  await db.write(async (tx) => {
    await putBack(tx, actor, id, 'deleted');
    await tx.run('UPDATE wastage_records SET deleted = 1 WHERE id = ?', [id]);
    await logAction(tx, actor, 'WASTAGE_DELETE', { type: 'wastage', id });
  });
}

async function putBack(tx: SqlDriver, actor: Actor, id: number, what: string) {
  const row = await tx.get<{ product_id: number; quantity: number; reason: WastageReason; batch_allocations: string }>(
    'SELECT product_id, quantity, reason, batch_allocations FROM wastage_records WHERE id = ? AND deleted = 0', [id],
  );
  if (!row) throw new Error('This wastage record no longer exists.');
  // The same type with a plus quantity, so a loss report cancels it out
  await changeStock(tx, {
    productId: row.product_id, quantity: row.quantity, type: WASTAGE_REASONS[row.reason] ?? 'wastage',
    reason: `Wastage ${what}: ${row.reason}`, userId: actor.id,
    restore: JSON.parse(row.batch_allocations || '[]') as Allocation[],
  });
}
