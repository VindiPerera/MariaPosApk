import type { Database } from '@/db/database';
import type { SqlDriver } from '@/db/types';
import type { CartLine } from './cart';
import { round6 } from './numbers';
import type { Actor } from './permissions';
import { requireShift } from './shifts';
import { writeTableOrder } from './tableOrders';
import { utcNow } from './time';

export interface KotItem { product_name: string; quantity: number; is_unit: boolean; unit_label: string; is_parcel: boolean }
export interface KotTicket {
  id: number;
  kot_number: number;
  order_number: number;
  table_number: number | null;
  items: KotItem[];
  /** Local time. */
  time: string;
  cashier: string;
}

export const formatOrderNumber = (value: number) => String(value).padStart(2, '0');
/** An amount from the calculator is nothing the kitchen can make. */
export const unsentQuantity = (line: CartLine) => (line.custom ? 0 : Math.max(round6(line.quantity - line.kot_sent_qty), 0));

/**
 * Records a kitchen ticket with only what the kitchen does not have yet, and marks it as sent.
 * Every ticket gets the next order number of the day. With `only`, other unsent lines stay unsent.
 */
export async function sendKot(
  db: Database, actor: Actor, lines: CartLine[], table: { id: number; number: number } | null,
  only: (line: CartLine) => boolean = () => true,
): Promise<{ ticket: KotTicket; lines: CartLine[] }> {
  // Takeaway and delivery orders are packed anyway
  const items = lines.filter((l) => only(l) && unsentQuantity(l) > 0).map((l): KotItem => ({
    product_name: l.product_name, quantity: unsentQuantity(l), is_unit: l.unit !== null, unit_label: l.unit ?? '', is_parcel: !!table && l.is_parcel,
  }));
  if (!items.length) throw new Error('The kitchen already has everything in this order.');
  const sent = lines.map((l) => (only(l) ? { ...l, kot_sent_qty: l.quantity } : l));
  const id = await db.write(async (tx) => {
    const shift = await requireShift(tx, actor.id);
    const orderId = table ? await writeTableOrder(tx, actor, table.id, sent) : null;
    await tx.run('UPDATE shifts SET kot_counter = COALESCE(kot_counter, 0) + 1 WHERE id = ?', [shift.id]);
    const { lastInsertRowId } = await tx.run(
      `INSERT INTO kot_tickets (table_order_id, shift_id, kot_number, order_number, table_number, items_json, printed_at)
       SELECT ?, id, kot_counter, ?, ?, ?, ? FROM shifts WHERE id = ?`,
      [orderId, await nextOrderNumber(tx), table?.number ?? null, JSON.stringify(items), utcNow(), shift.id],
    );
    return lastInsertRowId;
  });
  return { ticket: (await listKots(db, { id }))[0], lines: sent };
}

/** Starts again at 1 every day. Kept in app_settings under the desktop's keys. */
async function nextOrderNumber(tx: SqlDriver): Promise<number> {
  const row = await tx.get<{ today: string; day: string | null; n: string | null }>(
    `SELECT date('now', 'localtime') AS today, (SELECT value FROM app_settings WHERE key = 'order_number_date') AS day,
       (SELECT value FROM app_settings WHERE key = 'order_number_counter') AS n`,
  );
  const next = row!.day === row!.today ? (Number(row!.n) || 0) + 1 : 1;
  await tx.run(
    "INSERT OR REPLACE INTO app_settings (key, value) VALUES ('order_number_date', ?), ('order_number_counter', ?)",
    [row!.today, String(next)],
  );
  return next;
}

export async function listKots(db: Database, options: { id?: number; userId?: number; limit?: number } = {}): Promise<KotTicket[]> {
  const rows = await db.all<Omit<KotTicket, 'items'> & { items_json: string }>(
    `SELECT k.id, k.kot_number, k.order_number, k.table_number, k.items_json, datetime(k.printed_at, 'localtime') AS time,
       COALESCE(NULLIF(u.full_name, ''), u.username, '') AS cashier
     FROM kot_tickets k LEFT JOIN shifts s ON s.id = k.shift_id LEFT JOIN users u ON u.id = s.user_id
     WHERE (?1 IS NULL OR k.id = ?1) AND (?2 IS NULL OR s.user_id = ?2) ORDER BY k.id DESC LIMIT ?3`,
    [options.id ?? null, options.userId ?? null, options.limit ?? 100],
  );
  return rows.map(({ items_json, ...row }) => ({ ...row, items: JSON.parse(items_json) as KotItem[] }));
}
