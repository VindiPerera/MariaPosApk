import type { Database } from '@/db/database';
import type { Amount, CartLine, Extras, OrderType } from './cart';
import { newLineKey } from './cart';
import type { Actor } from './permissions';

/** A bill that is put aside, to go on with later. Orders of a table are not held: they wait on their table. */
export interface HeldCart {
  lines: CartLine[];
  orderType: OrderType;
  orderNumber: number | null;
  wholesale: boolean;
  billDiscount: Amount | null;
  waiveCharge: boolean;
  customCharge: Amount | null;
  extras: Extras;
  customer: { name: string; phone: string };
  approvedBy: Actor | null;
}
export interface HeldOrder { id: number; created_at: string; by: string; items: number; total: number; cart: HeldCart }

/** Stock is not put aside: it is checked again when the bill is paid. */
export async function holdOrder(db: Database, actor: Actor, cart: HeldCart, total: number): Promise<void> {
  if (!cart.lines.length) throw new Error('The bill is empty.');
  await db.run('INSERT INTO held_orders (user_id, items, total, order_json) VALUES (?, ?, ?, ?)', [actor.id, cart.lines.length, total, JSON.stringify(cart)]);
}

export async function listHeld(db: Database): Promise<HeldOrder[]> {
  const rows = await db.all<Omit<HeldOrder, 'cart'> & { order_json: string }>(
    `SELECT h.id, h.created_at, COALESCE(NULLIF(u.full_name, ''), u.username, '') AS by, h.items, h.total, h.order_json
     FROM held_orders h LEFT JOIN users u ON u.id = h.user_id ORDER BY h.id DESC`,
  );
  return rows.map(({ order_json, ...row }) => ({ ...row, cart: JSON.parse(order_json) as HeldCart }));
}

export const countHeld = async (db: Database) => (await db.get<{ n: number }>('SELECT COUNT(*) AS n FROM held_orders'))!.n;

/** Takes a held bill off the list, so nobody else can open it too. */
export const takeHeld = (db: Database, id: number): Promise<HeldCart> => db.write(async (tx) => {
  const row = await tx.get<{ order_json: string }>('SELECT order_json FROM held_orders WHERE id = ?', [id]);
  if (!row) throw new Error('This bill is no longer on hold.');
  await tx.run('DELETE FROM held_orders WHERE id = ?', [id]);
  const cart = JSON.parse(row.order_json) as HeldCart;
  return { ...cart, lines: cart.lines.map((l) => ({ ...l, key: newLineKey() })) };
});
