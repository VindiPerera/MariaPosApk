import type { Database } from '@/db/database';
import type { SqlDriver } from '@/db/types';
import { logAction } from './audit';
import { formatQuantity, round6 } from './numbers';
import type { Actor } from './permissions';
import { checkItem, claimBarcode, insertProduct, updateProduct } from './products';
import type { Table } from './reports';
import { changeStock, requireInventory, requireWholeQuantity } from './stock';
import { utcNow } from './time';

/**
 * The Store (warehouse) has its own quantity of each product, apart from the stock in the shop, which is what billing
 * sells. A transfer moves it to the shop. It stays on this phone: only what reaches the shop is synced.
 */
export interface StoreItem {
  id: number; name: string; barcode: string; category: string; quantity: number; cost: number; value: number; shop: number;
  unit: string | null;
  /** Made in the Store and not in the shop yet. */
  store_only: number;
}

/** Every word must be in the name or barcode, in any order. */
const wordsSql = (search: string) => {
  const words = search.trim().split(/\s+/).filter(Boolean);
  return {
    sql: words.map(() => "AND (p.name LIKE ? ESCAPE '\\' OR COALESCE(p.barcode, '') LIKE ? ESCAPE '\\')").join(' '),
    params: words.flatMap((w) => { const like = `%${w.replace(/[\\%_]/g, '\\$&')}%`; return [like, like]; }),
  };
};

const ITEM = `
  SELECT p.id, p.name, COALESCE(p.barcode, '') AS barcode, COALESCE(c.name, '') AS category, w.quantity, w.avg_cost AS cost, w.quantity * w.avg_cost AS value,
    COALESCE(p.stock_quantity, 0) AS shop, CASE WHEN p.product_type = 'unit' THEN COALESCE(p.unit, '') END AS unit, COALESCE(p.store_only, 0) AS store_only
  FROM warehouse_stock w JOIN products p ON p.id = w.product_id LEFT JOIN categories c ON c.id = p.category_id
  WHERE p.deleted = 0 AND (p.is_active = 1 OR p.store_only = 1 OR w.quantity > 0)`;

export function listStore(db: Database, search = '', limit = 100) {
  const words = wordsSql(search);
  return db.all<StoreItem>(`${ITEM} ${words.sql} ORDER BY p.name COLLATE NOCASE, p.id LIMIT ?`, [...words.params, limit]);
}

export const getStoreTotals = async (db: Database) =>
  (await db.get<{ products: number; value: number }>(`SELECT COUNT(*) AS products, COALESCE(SUM(value), 0) AS value FROM (${ITEM})`))!;

/** Shop products that are not in the Store list yet. */
export function listNotInStore(db: Database, search: string, limit = 15) {
  const words = wordsSql(search);
  return db.all<{ id: number; name: string; shop: number }>(
    `SELECT p.id, p.name, COALESCE(p.stock_quantity, 0) AS shop FROM products p
     WHERE p.is_active = 1 AND p.deleted = 0 AND p.is_unlimited = 0 AND COALESCE(p.has_variants, 0) = 0
       AND p.id NOT IN (SELECT product_id FROM warehouse_stock) ${words.sql} ORDER BY p.name COLLATE NOCASE LIMIT ?`, [...words.params, limit],
  );
}

const stored = (tx: Pick<SqlDriver, 'get'>, id: number) => tx.get<{ name: string; quantity: number; cost: number; store_only: number }>(
  `SELECT p.name, w.quantity, w.avg_cost AS cost, COALESCE(p.store_only, 0) AS store_only FROM warehouse_stock w JOIN products p ON p.id = w.product_id
   WHERE w.product_id = ? AND p.deleted = 0`, [id]);

async function requireStored(tx: SqlDriver, id: number) {
  const item = await stored(tx, id);
  if (!item) throw new Error('This product is not in the Store.');
  return item;
}

const write = (tx: SqlDriver, id: number, quantity: number, cost: number) => tx.run(
  `INSERT INTO warehouse_stock (product_id, quantity, avg_cost) VALUES (?1, ?2, ?3)
   ON CONFLICT(product_id) DO UPDATE SET quantity = ?2, avg_cost = ?3, updated_at = datetime('now', 'localtime')`, [id, round6(quantity), cost]);

const record = (tx: SqlDriver, actor: Actor, move: { id: number; quantity: number; type: 'receive' | 'adjustment' | 'transfer_out'; cost?: number; reason?: string; reference?: string }) =>
  tx.run('INSERT INTO warehouse_history (product_id, quantity_change, change_type, unit_cost, reason, reference, user_id) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [move.id, move.quantity, move.type, move.cost ?? 0, move.reason ?? '', move.reference ?? '', actor.id]);

/** Puts a shop product on the Store's list, with nothing in it yet. */
export async function addToStore(db: Database, actor: Actor, id: number): Promise<void> {
  requireInventory(actor);
  await db.write(async (tx) => {
    const product = await tx.get('SELECT 1 AS found FROM products WHERE id = ? AND deleted = 0 AND is_unlimited = 0 AND COALESCE(has_variants, 0) = 0', [id]);
    if (!product) throw new Error('This product cannot be kept in the Store.');
    await tx.run('INSERT OR IGNORE INTO warehouse_stock (product_id) VALUES (?)', [id]);
  });
}

/** Adds goods to the Store, and puts the product on its list. The cost becomes the average of everything in it. */
export async function addToStoreStock(tx: SqlDriver, actor: Actor, id: number, goods: { quantity: number; cost: number; reference: string; reason?: string }): Promise<void> {
  const old = (await stored(tx, id)) ?? { quantity: 0, cost: 0 };
  const total = old.quantity + goods.quantity;
  await write(tx, id, total, round6((old.quantity * old.cost + goods.quantity * goods.cost) / total));
  await record(tx, actor, { id, quantity: goods.quantity, type: 'receive', cost: goods.cost, reference: goods.reference, reason: goods.reason });
}

/** New goods come into the Store. The cost becomes the average of everything in it. */
export async function receiveIntoStore(db: Database, actor: Actor, id: number, input: { quantity: number; cost: number; reference: string }): Promise<void> {
  requireInventory(actor);
  const { quantity, cost } = input;
  if (!(quantity > 0)) throw new Error('Enter a quantity greater than 0.');
  if (!(cost >= 0)) throw new Error('Enter a valid cost.');
  await db.write(async (tx) => {
    const item = await requireStored(tx, id);
    await requireWholeQuantity(tx, id, quantity);
    await addToStoreStock(tx, actor, id, { quantity, cost, reference: input.reference.trim() });
    await logAction(tx, actor, 'STORE_RECEIVE', { type: 'product', id, details: `${formatQuantity(quantity)} x ${item.name}` });
  });
}

/** Corrects the Store's quantity after counting. */
export async function countStore(db: Database, actor: Actor, id: number, counted: number, reason: string): Promise<void> {
  requireInventory(actor);
  if (!(counted >= 0)) throw new Error('Enter what you counted.');
  await db.write(async (tx) => {
    const item = await requireStored(tx, id);
    await requireWholeQuantity(tx, id, counted);
    const change = round6(counted - item.quantity);
    if (!change) throw new Error('This is already the quantity in the Store.');
    await write(tx, id, counted, item.cost);
    await record(tx, actor, { id, quantity: change, type: 'adjustment', cost: item.cost, reason: reason.trim() });
    await logAction(tx, actor, 'STORE_ADJUST', { type: 'product', id, details: `${item.name}: ${change > 0 ? '+' : ''}${formatQuantity(change)}. ${reason.trim()}` });
  });
}

export interface StoreProductInput {
  name: string; barcode: string; category_id: number | null; unit: string | null; price: number; cost: number; wholesale_price: number; min_stock_level: number;
  /** What is in the Store already. Only for a new product. */
  stock: number;
}

/** Only for a product that has not been in the shop. The others are edited in Inventory. */
export const getStoreProduct = (db: Pick<SqlDriver, 'get'>, id: number) => db.get<StoreProductInput & { store_only: number }>(
  `SELECT name, COALESCE(barcode, '') AS barcode, category_id, CASE WHEN product_type = 'unit' THEN unit END AS unit, price, COALESCE(cost, 0) AS cost,
     COALESCE(wholesale_price, 0) AS wholesale_price, COALESCE(min_stock_level, 0) AS min_stock_level, 0 AS stock, COALESCE(store_only, 0) AS store_only
   FROM products WHERE id = ? AND deleted = 0`, [id]);

/** Makes or edits a product that is only in the Store. Billing, Inventory and the cloud do not see it until its first transfer. */
export async function saveStoreProduct(db: Database, actor: Actor, input: StoreProductInput, id?: number): Promise<number> {
  requireInventory(actor);
  const name = input.name.trim();
  if (!name) throw new Error('Enter the product name.');
  checkItem(input, input.unit, name);
  return db.write(async (tx) => {
    if (id && !(await getStoreProduct(tx, id))?.store_only) throw new Error('This product is already in the shop. Edit it in Inventory.');
    const columns = {
      name, barcode: await claimBarcode(tx, input.barcode, id), category_id: input.category_id, price: input.price, cost: input.cost,
      wholesale_price: input.wholesale_price, min_stock_level: input.min_stock_level, product_type: input.unit ? 'unit' : 'normal', unit: input.unit,
    };
    if (id) {
      const { quantity } = await requireStored(tx, id);
      if (!input.unit && !Number.isInteger(quantity)) throw new Error(`The Store has ${formatQuantity(quantity)} of it, so it must keep a unit.`);
      await updateProduct(tx, id, columns);
      await logAction(tx, actor, 'STORE_PRODUCT_EDIT', { type: 'product', id, details: name });
      return id;
    }
    const added = await insertProduct(tx, { ...columns, stock_quantity: 0, is_active: 0, store_only: 1 });
    await write(tx, added, input.stock, input.stock > 0 ? input.cost : 0);
    if (input.stock > 0) await record(tx, actor, { id: added, quantity: input.stock, type: 'receive', cost: input.cost, reference: 'Opening stock' });
    await logAction(tx, actor, 'STORE_PRODUCT_ADD', { type: 'product', id: added, details: name });
    return added;
  });
}

/** Takes a product off the Store list. One that was never in the shop is deleted. */
export async function removeFromStore(db: Database, actor: Actor, id: number): Promise<void> {
  requireInventory(actor);
  await db.write(async (tx) => {
    const item = await requireStored(tx, id);
    if (!item.store_only && item.quantity > 0) {
      throw new Error(`The Store still has ${formatQuantity(item.quantity)} of ${item.name}. Transfer it to the shop first, or correct the quantity to 0.`);
    }
    // It keeps store_only, so the cloud never hears of a product it does not know
    if (item.store_only) await tx.run('UPDATE products SET deleted = 1, barcode = NULL, updated_at = ? WHERE id = ?', [utcNow(), id]);
    await tx.run('DELETE FROM warehouse_stock WHERE product_id = ?', [id]);
    await logAction(tx, actor, 'STORE_REMOVE', { type: 'product', id, details: item.name });
  });
}

/** Moves goods from the Store to the shop in one step. Returns the transfer's number. */
export async function transferToShop(db: Database, actor: Actor, items: { id: number; quantity: number }[], notes: string): Promise<string> {
  requireInventory(actor);
  if (!items.length) throw new Error('Add a product to transfer.');
  if (new Set(items.map((i) => i.id)).size !== items.length) throw new Error('A product is in the list twice.');
  return db.write(async (tx) => {
    const row = await tx.get<{ base: string }>("SELECT 'TRF' || strftime('%Y%m%d%H%M%S', 'now', 'localtime') AS base");
    // Two transfers in the same second
    const same = await tx.get<{ n: number }>("SELECT COUNT(*) AS n FROM stock_transfers WHERE transfer_number = ?1 OR transfer_number LIKE ?1 || '-%'", [row!.base]);
    const number = same!.n ? `${row!.base}-${same!.n + 1}` : row!.base;
    const { lastInsertRowId: transfer } = await tx.run('INSERT INTO stock_transfers (transfer_number, user_id, notes) VALUES (?, ?, ?)', [number, actor.id, notes.trim()]);
    for (const { id, quantity } of items) {
      const item = await requireStored(tx, id);
      if (!(quantity > 0)) throw new Error(`${item.name}: enter a quantity greater than 0.`);
      if (round6(quantity) > round6(item.quantity)) throw new Error(`${item.name}: the Store has only ${formatQuantity(item.quantity)}.`);
      await requireWholeQuantity(tx, id, quantity);
      await write(tx, id, item.quantity - quantity, item.cost);
      await record(tx, actor, { id, quantity: -quantity, type: 'transfer_out', cost: item.cost, reference: number });
      await tx.run('INSERT INTO stock_transfer_items (transfer_id, product_id, quantity, unit_cost) VALUES (?, ?, ?, ?)', [transfer, id, quantity, item.cost]);
      // Its first transfer makes it a shop product
      if (item.store_only) await tx.run('UPDATE products SET is_active = 1, store_only = 0, updated_at = ? WHERE id = ?', [utcNow(), id]);
      const { price } = (await tx.get<{ price: number }>('SELECT price FROM products WHERE id = ?', [id]))!;
      await changeStock(tx, { productId: id, quantity, type: 'transfer_in', reason: `Transfer ${number} from the Store`, userId: actor.id, values: { price, cost: item.cost } });
    }
    await logAction(tx, actor, 'STORE_TRANSFER', { type: 'transfer', id: number, details: `${items.length} product(s)` });
    return number;
  });
}

const during = (column: string) => `${column} >= ?1 AND ${column} < date(?2, '+1 day')`;
const BY = "COALESCE(NULLIF(u.full_name, ''), u.username, '')";

export interface Transfer { id: number; transfer_number: string; created_at: string; by: string; notes: string; products: number; quantity: number; value: number }
export const listTransfers = (db: Database, from: string, to: string) => db.all<Transfer>(
  `SELECT t.id, t.transfer_number, t.created_at, ${BY} AS by, COALESCE(t.notes, '') AS notes, COUNT(i.id) AS products, COALESCE(SUM(i.quantity), 0) AS quantity,
     COALESCE(SUM(i.quantity * i.unit_cost), 0) AS value
   FROM stock_transfers t LEFT JOIN stock_transfer_items i ON i.transfer_id = t.id LEFT JOIN users u ON u.id = t.user_id
   WHERE ${during('t.created_at')} GROUP BY t.id ORDER BY t.id DESC`, [from, to]);

export const listTransferItems = (db: Database, transfer: number) => db.all<{ name: string; quantity: number; cost: number }>(
  'SELECT p.name, i.quantity, i.unit_cost AS cost FROM stock_transfer_items i JOIN products p ON p.id = i.product_id WHERE i.transfer_id = ? ORDER BY i.id', [transfer]);

const MOVES: Record<string, string> = { receive: 'Received', transfer_out: 'Transferred to shop', adjustment: 'Correction' };

/** Everything that came into and left the Store. */
export async function getStoreReport(db: Database, from: string, to: string): Promise<Table[]> {
  const rows = await db.all<{ at: string; name: string; type: string; quantity: number; cost: number; note: string; by: string }>(
    `SELECT h.created_at AS at, p.name, h.change_type AS type, h.quantity_change AS quantity, COALESCE(h.unit_cost, 0) AS cost,
       TRIM(COALESCE(h.reference, '') || '  ' || COALESCE(h.reason, '')) AS note, ${BY} AS by
     FROM warehouse_history h JOIN products p ON p.id = h.product_id LEFT JOIN users u ON u.id = h.user_id
     WHERE ${during('h.created_at')} ORDER BY h.id DESC`, [from, to]);
  const total = (type: string) => round6(rows.reduce((sum, r) => sum + (r.type === type ? r.quantity : 0), 0));
  return [
    { title: 'Summary', columns: [{ label: '', kind: 'text' }, { label: 'Quantity', kind: 'number' }],
      rows: [['Received', total('receive')], ['Transferred to shop', -total('transfer_out')], ['Corrections', total('adjustment')]] },
    { title: 'Movements', empty: 'Nothing in these days.', columns: [{ label: 'Product', kind: 'text' }, { label: 'Date', kind: 'text' }, { label: 'What', kind: 'text' },
      { label: 'Cost', kind: 'money' }, { label: 'Note', kind: 'text' }, { label: 'By', kind: 'text' }, { label: 'Quantity', kind: 'number' }],
    rows: rows.map((r) => [r.name, r.at.slice(0, 16), MOVES[r.type] ?? r.type, r.cost, r.note, r.by, r.quantity]) },
  ];
}
