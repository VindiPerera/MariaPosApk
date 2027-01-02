import type { Database } from '@/db/database';
import type { SqlDriver } from '@/db/types';
import { logAction } from './audit';
import { lineSubtotal, newLineKey, type CartLine } from './cart';
import { CUSTOM_BARCODE } from './customItems';
import type { Actor } from './permissions';
import type { DiscountType } from './products';
import { requireShift } from './shifts';
import { utcNow } from './time';

export interface TableSummary {
  id: number;
  table_number: number;
  order_id: number | null;
  items: number;
  /** Before tax and charges. */
  amount: number;
  opened_at: string | null;
}

export const listTables = (db: Database) =>
  db.all<TableSummary>(
    `SELECT t.id, t.table_number, o.id AS order_id, COUNT(i.id) AS items, COALESCE(SUM(i.subtotal), 0) AS amount,
       datetime(o.opened_at, 'localtime') AS opened_at
     FROM restaurant_tables t
     LEFT JOIN table_orders o ON o.table_id = t.id AND o.status = 'open'
     LEFT JOIN table_order_items i ON i.table_order_id = o.id
     WHERE t.is_active = 1 GROUP BY t.id, o.id ORDER BY t.table_number`,
  );

const findOrder = (db: Pick<SqlDriver, 'get'>, tableId: number) =>
  db.get<{ id: number }>("SELECT id FROM table_orders WHERE table_id = ? AND status = 'open' ORDER BY id DESC LIMIT 1", [tableId]);

/** The table's order. Tax is read fresh, because the saved lines do not have it. */
export async function loadTableLines(db: Pick<SqlDriver, 'get' | 'all'>, tableId: number): Promise<CartLine[]> {
  const order = await findOrder(db, tableId);
  if (!order) return [];
  const rows = await db.all<Omit<CartLine, 'key' | 'unit' | 'is_parcel' | 'custom' | 'no_kot'> & { custom: number; no_kot: number; is_unit: number; unit_label: string; is_parcel: number }>(
    `SELECT i.product_id, i.product_name, i.quantity, i.unit_price, i.discount_type, i.discount_value, i.discount_amount,
       i.is_unit, i.unit_label, i.kot_sent_qty, i.is_parcel, COALESCE(p.barcode, '') = ?2 AS custom, COALESCE(p.kot_enabled, 1) = 0 AS no_kot, t.id AS tax_class_id, COALESCE(t.rate, 0) AS tax_rate
     FROM table_order_items i JOIN products p ON p.id = i.product_id
     LEFT JOIN tax_classes t ON t.deleted = 0 AND COALESCE(p.barcode, '') != ?2
       AND t.id = COALESCE(p.tax_class_id, (SELECT id FROM tax_classes WHERE is_default = 1 AND deleted = 0 LIMIT 1))
     WHERE i.table_order_id = ?1 ORDER BY i.id`,
    [order.id, CUSTOM_BARCODE],
  );
  return rows.map(({ is_unit, unit_label, is_parcel, custom, no_kot, discount_type, ...row }) => ({
    ...row, key: newLineKey(), discount_type: discount_type as DiscountType, unit: is_unit ? unit_label : null, is_parcel: !!is_parcel,
    ...(custom ? { custom: true } : {}), ...(no_kot ? { no_kot: true } : {}),
  }));
}

/** Saves the table's whole order. The first item opens the table; removing the last one frees it. */
export async function writeTableOrder(tx: SqlDriver, actor: Actor, tableId: number, lines: CartLine[]): Promise<number | null> {
  const shift = await requireShift(tx, actor.id);
  const now = utcNow();
  let orderId = (await findOrder(tx, tableId))?.id ?? null;
  if (!lines.length) {
    if (orderId) {
      const sent = await tx.get('SELECT 1 AS found FROM kot_tickets WHERE table_order_id = ? LIMIT 1', [orderId]);
      await tx.run('DELETE FROM table_order_items WHERE table_order_id = ?', [orderId]);
      await closeOrder(tx, orderId, 'cancelled', null);
      if (sent) await logAction(tx, actor, 'TABLE_ORDER_CANCEL', { type: 'table_order', id: orderId, details: 'After it was sent to the kitchen' });
    }
    return null;
  }
  if (!orderId) {
    const table = await tx.get<{ is_active: number }>('SELECT is_active FROM restaurant_tables WHERE id = ?', [tableId]);
    if (!table?.is_active) throw new Error('This table is no longer available.');
    orderId = (await tx.run(
      "INSERT INTO table_orders (table_id, shift_id, status, opened_at, updated_at) VALUES (?, ?, 'open', ?, ?)",
      [tableId, shift.id, now, now],
    )).lastInsertRowId;
    await tx.run("UPDATE restaurant_tables SET status = 'occupied', updated_at = ? WHERE id = ?", [now, tableId]);
  }
  await tx.run('DELETE FROM table_order_items WHERE table_order_id = ?', [orderId]);
  for (const l of lines) {
    await tx.run(
      `INSERT INTO table_order_items (table_order_id, product_id, product_name, quantity, unit_price, discount_type,
         discount_value, discount_amount, subtotal, is_unit, unit_label, kot_sent_qty, is_parcel, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [orderId, l.product_id, l.product_name, l.quantity, l.unit_price, l.discount_type, l.discount_value, l.discount_amount,
        lineSubtotal(l), l.unit === null ? 0 : 1, l.unit ?? '', l.kot_sent_qty, l.is_parcel ? 1 : 0, now],
    );
  }
  await tx.run('UPDATE table_orders SET updated_at = ? WHERE id = ?', [now, orderId]);
  return orderId;
}

export const saveTableOrder = (db: Database, actor: Actor, tableId: number, lines: CartLine[]) =>
  db.write((tx) => writeTableOrder(tx, actor, tableId, lines));

/** Ends the order and frees its table. */
export async function closeOrder(tx: SqlDriver, orderId: number, status: 'billed' | 'cancelled', saleId: number | null) {
  const now = utcNow();
  await tx.run('UPDATE table_orders SET status = ?, sale_id = ?, updated_at = ? WHERE id = ?', [status, saleId, now, orderId]);
  await tx.run(
    "UPDATE restaurant_tables SET status = 'free', updated_at = ? WHERE id = (SELECT table_id FROM table_orders WHERE id = ?)",
    [now, orderId],
  );
}
