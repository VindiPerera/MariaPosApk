import { getRandomBytes, randomUUID } from 'expo-crypto';
import type { Database } from '@/db/database';
import type { SqlDriver, SqlValue } from '@/db/types';
import { logAction } from './audit';
import type { Actor } from './permissions';
import { round6 } from './numbers';
import { addBatch, changeStock, OPENING_STOCK_TIME, requireInventory } from './stock';
import { utcNow } from './time';
import { buildTree, MAX_VARIANTS, parseTree, pathFromAttributes, pathLabel, type OptionPath } from './variants';

export const UNITS = ['KG', 'g', 'L', 'ml', 'pcs', 'dozen', 'm', 'cm', 'ft', 'inch', 'box', 'bottle', 'can', 'pack'];
export type DiscountType = 'none' | 'fixed' | 'percentage';

export interface ProductListItem {
  id: number;
  name: string;
  barcode: string | null;
  category: string | null;
  price: number;
  max_price: number;
  stock: number;
  low: number;
  is_unlimited: number;
  unit: string | null;
  image_path: string | null;
  variants: number;
}

export type ProductFilter = 'all' | 'low';

/** One row per product. A product with variants shows their total stock and price range. */
export function listProducts(
  db: Database, options: { search?: string; filter?: ProductFilter; limit?: number; offset?: number } = {},
): Promise<ProductListItem[]> {
  const like = `%${(options.search ?? '').trim().replace(/[\\%_]/g, '\\$&')}%`;
  return db.all<ProductListItem>(
    `SELECT p.id, p.name, p.barcode, c.name AS category, p.is_unlimited, p.unit, p.image_path,
       COUNT(v.id) AS variants,
       COALESCE(MIN(v.price), p.price) AS price, COALESCE(MAX(v.price), p.price) AS max_price,
       COALESCE(SUM(v.stock_quantity), p.stock_quantity, 0) AS stock,
       CASE WHEN COALESCE(p.has_variants, 0) = 1
         THEN MAX(COALESCE(v.stock_quantity <= v.min_stock_level AND v.is_unlimited = 0, 0))
         ELSE p.is_unlimited = 0 AND p.stock_quantity <= p.min_stock_level END AS low
     FROM products p
     LEFT JOIN categories c ON c.id = p.category_id
     LEFT JOIN products v ON v.parent_id = p.id AND v.deleted = 0 AND v.is_active = 1
     WHERE p.is_active = 1 AND p.deleted = 0 AND p.parent_id IS NULL
       AND (p.name LIKE ?1 ESCAPE '\\' OR p.barcode LIKE ?1 ESCAPE '\\' OR EXISTS (
         SELECT 1 FROM products x WHERE x.parent_id = p.id AND x.deleted = 0
           AND (x.name LIKE ?1 ESCAPE '\\' OR x.barcode LIKE ?1 ESCAPE '\\')))
     GROUP BY p.id ${options.filter === 'low' ? 'HAVING low = 1' : ''}
     ORDER BY p.name COLLATE NOCASE, p.id LIMIT ?2 OFFSET ?3`,
    [like, options.limit ?? 50, options.offset ?? 0],
  );
}

export interface StockItem { id: number; name: string; barcode: string | null; stock: number; product_type: string; unit: string | null; cost: number; price: number }

/** Products and variants whose stock is counted, for wastage and similar pickers. */
export function searchStockItems(db: Database, search: string, limit = 20): Promise<StockItem[]> {
  const like = `%${search.trim().replace(/[\\%_]/g, '\\$&')}%`;
  return db.all<StockItem>(
    `SELECT id, name, barcode, COALESCE(stock_quantity, 0) AS stock, product_type, unit, COALESCE(cost, 0) AS cost, price FROM products
     WHERE is_active = 1 AND deleted = 0 AND is_unlimited = 0 AND COALESCE(has_variants, 0) = 0
       AND (name LIKE ?1 ESCAPE '\\' OR barcode LIKE ?1 ESCAPE '\\')
     ORDER BY name COLLATE NOCASE LIMIT ?2`,
    [like, limit],
  );
}

export interface ExpiringBatch { batch_id: number; product_id: number; name: string; lot_number: string | null; expire_date: string; quantity: number }

/** Uses each batch's own date, or the product's date when the batch has none. */
export const listExpiring = (db: Database, days = 30) =>
  db.all<ExpiringBatch>(
    `SELECT * FROM (
       SELECT b.id AS batch_id, p.id AS product_id, p.name, b.lot_number, b.quantity_remaining AS quantity,
         COALESCE(NULLIF(b.expire_date, ''), NULLIF(p.expire_date, '')) AS expire_date
       FROM stock_batches b JOIN products p ON p.id = b.product_id
       WHERE b.deleted = 0 AND b.quantity_remaining > 0 AND p.is_active = 1 AND p.is_unlimited = 0)
     WHERE expire_date <= date('now', 'localtime', ?) ORDER BY expire_date, name`,
    [`+${days} days`],
  );

export interface VariantInput {
  /** Set for a variant that is already saved. */
  id?: number;
  path: OptionPath;
  barcode: string;
  price: number;
  cost: number;
  wholesale_price: number;
  min_stock_level: number;
  /** Opening stock, used only for a new variant. */
  stock: number;
  is_active: boolean;
}

export interface ProductInput {
  name: string;
  barcode: string;
  category_id: number | null;
  tax_class_id: number | null;
  hsn_sac_code: string;
  price: number;
  cost: number;
  wholesale_price: number;
  /** Opening stock, used only for a new product. Later changes go through Adjust stock. */
  stock: number;
  min_stock_level: number;
  description: string;
  discount_type: DiscountType;
  discount_value: number;
  is_unlimited: boolean;
  unit: string | null;
  expire_date: string;
  /** Printed on labels. Left out: nothing is said about it. */
  manufactured_date?: string;
  image_path: string | null;
  /** null for an ordinary product */
  variants: VariantInput[] | null;
  /** Stock that sells at another price. null: all stock takes the main price. Left out: nothing is said about it. */
  second?: SecondPrice | null;
  /** Goes on kitchen tickets. Left out: nothing is said about it. */
  kot?: boolean;
  /** Also puts a new product on the Store's list. */
  inStore?: boolean;
}

export interface SecondPrice {
  price: number;
  cost: number;
  /** Stock at this price now. Not used when saving. */
  stock: number;
  /** New stock at this price. */
  add: number;
}

interface ProductRow {
  id: number; name: string; barcode: string | null; category_id: number | null; tax_class_id: number | null;
  hsn_sac_code: string | null; price: number; cost: number | null; wholesale_price: number | null;
  stock_quantity: number | null; min_stock_level: number | null; description: string | null;
  discount_type: DiscountType | null; discount_value: number | null; is_unlimited: number; product_type: string;
  unit: string | null; expire_date: string | null; manufactured_date: string | null; image_path: string | null; has_variants: number;
  variant_options: string | null; variant_attributes: string | null; is_active: number; parent_id: number | null; kot_enabled: number | null;
}

export async function getProduct(db: Database, id: number): Promise<ProductInput | null> {
  const row = await db.get<ProductRow>('SELECT * FROM products WHERE id = ? AND deleted = 0', [id]);
  if (!row) return null;
  let variants: VariantInput[] | null = null;
  if (row.has_variants) {
    const tree = parseTree(row.variant_options);
    const rows = await db.all<ProductRow>('SELECT * FROM products WHERE parent_id = ? AND deleted = 0 ORDER BY id', [id]);
    variants = rows.map((v) => ({
      id: v.id, path: pathFromAttributes(tree, JSON.parse(v.variant_attributes || '{}')), barcode: v.barcode ?? '',
      price: v.price, cost: v.cost ?? 0, wholesale_price: v.wholesale_price ?? 0,
      min_stock_level: v.min_stock_level ?? 0, stock: v.stock_quantity ?? 0, is_active: !!v.is_active,
    }));
  }
  return {
    name: row.name, barcode: row.barcode ?? '', category_id: row.category_id, tax_class_id: row.tax_class_id,
    hsn_sac_code: row.hsn_sac_code ?? '', price: row.price, cost: row.cost ?? 0,
    wholesale_price: row.wholesale_price ?? 0, stock: row.stock_quantity ?? 0,
    min_stock_level: row.min_stock_level ?? 0, description: row.description ?? '',
    discount_type: row.discount_type ?? 'none', discount_value: row.discount_value ?? 0,
    is_unlimited: !!row.is_unlimited, unit: row.product_type === 'unit' ? row.unit : null,
    expire_date: row.expire_date ?? '', manufactured_date: row.manufactured_date ?? '', image_path: row.image_path, variants, kot: row.kot_enabled !== 0,
    ...(row.has_variants || row.is_unlimited || row.product_type === 'unit' ? {} : { second: await getSecondPrice(db, id) }),
  };
}

const SECOND = `FROM stock_batches b JOIN products p ON p.id = b.product_id
  WHERE b.product_id = ? AND b.quantity_remaining > 0 AND b.deleted = 0 AND b.unit_price > 0 AND ABS(b.unit_price - p.price) >= 0.005`;

/** Stock on hand with another price than the product's. The newest one gives the price, as on the desktop. */
async function getSecondPrice(db: Pick<SqlDriver, 'all'>, id: number): Promise<SecondPrice | null> {
  const rows = await db.all<{ price: number; cost: number; stock: number }>(
    `SELECT b.unit_price AS price, COALESCE(b.unit_cost, 0) AS cost, b.quantity_remaining AS stock ${SECOND} ORDER BY b.received_at, b.id`, [id]);
  const newest = rows.at(-1);
  return newest ? { price: newest.price, cost: newest.cost, stock: round6(rows.reduce((sum, r) => sum + r.stock, 0)), add: 0 } : null;
}

function checkSecond({ second, unit, is_unlimited, variants, price }: ProductInput, hasStock: boolean) {
  if (!second) return;
  if (variants || unit || is_unlimited) throw new Error('A 2nd price is only for products that are sold by the item and counted.');
  if (!(second.price > 0)) throw new Error('Enter the 2nd selling price.');
  if (Math.abs(second.price - price) < 0.005) throw new Error('The 2nd price must be different from the selling price.');
  if (!(second.cost > 0)) throw new Error('Enter the 2nd cost.');
  if (!Number.isInteger(second.add) || second.add < 0) throw new Error('The 2nd quantity must be a whole number.');
  if (!second.add && !hasStock) throw new Error('Enter the 2nd quantity.');
}

/** Adds a product, or updates one when `id` is given. Variants are saved in the same step. */
export async function saveProduct(db: Database, actor: Actor, input: ProductInput, id?: number): Promise<number> {
  requireInventory(actor);
  const name = input.name.trim();
  if (!name) throw new Error('Enter the product name.');
  if (input.discount_type === 'percentage' && input.discount_value > 100) throw new Error('The discount cannot be more than 100%.');
  if (input.expire_date && !isDate(input.expire_date)) throw new Error('Enter the expiry date as YYYY-MM-DD.');
  if (input.manufactured_date && !isDate(input.manufactured_date)) throw new Error('Enter the manufactured date as YYYY-MM-DD.');
  if (input.manufactured_date && input.expire_date && input.manufactured_date > input.expire_date) throw new Error('The manufactured date is after the expiry date.');
  const { variants } = input;
  if (variants) checkVariants(variants, input.unit);
  else checkItem(input, input.unit, name);
  const { second } = input;

  return db.write(async (tx) => {
    const old = id
      ? await tx.get<ProductRow>('SELECT * FROM products WHERE id = ? AND deleted = 0', [id]) : null;
    if (id && !old) throw new Error('This product no longer exists.');
    const savedSecond = old && second ? await getSecondPrice(tx, old.id) : null;
    const secondIds = old && second !== undefined
      ? (await tx.all<{ id: number }>(`SELECT b.id ${SECOND}`, [old.id])).map((b) => b.id) : [];
    checkSecond(input, secondIds.length > 0);
    if (old?.parent_id) throw new Error('This is a variant. Edit its main product instead.');

    const shared = {
      category_id: input.category_id,
      tax_class_id: input.tax_class_id,
      hsn_sac_code: input.hsn_sac_code.trim() || null,
      description: input.description.trim(),
      discount_type: input.discount_type,
      discount_value: input.discount_type === 'none' ? 0 : input.discount_value,
      product_type: input.unit ? 'unit' : 'normal',
      unit: input.unit,
      ...(input.kot === undefined ? {} : { kot_enabled: input.kot ? 1 : 0 }),
    };
    const image = { image_path: input.image_path };

    let productId: number;
    if (variants) {
      if (old && !old.has_variants && (await hasHistory(tx, old.id))) {
        throw new Error('This product already has stock or sales. Add a new product for the variants instead.');
      }
      const parent = {
        ...shared, ...image, name, barcode: null, cost: 0, wholesale_price: 0, min_stock_level: 0, is_unlimited: 0,
        expire_date: '', has_variants: 1, variant_options: JSON.stringify(buildTree(variants.map((v) => v.path))),
        price: Math.min(...(variants.some((v) => v.is_active) ? variants.filter((v) => v.is_active) : variants).map((v) => v.price)),
      };
      productId = old ? old.id : await insertProduct(tx, { ...parent, stock_quantity: 0 });
      if (old) await updateProduct(tx, old.id, parent);
      await saveVariants(tx, actor, productId, name, shared, variants);
    } else {
      if (old?.has_variants) await removeVariants(tx, old.id);
      const product = {
        ...shared, ...image, name, price: input.price, cost: input.cost, wholesale_price: input.wholesale_price,
        min_stock_level: input.min_stock_level, is_unlimited: input.is_unlimited ? 1 : 0, expire_date: input.expire_date,
        ...(input.manufactured_date === undefined ? {} : { manufactured_date: input.manufactured_date || null }),
        has_variants: 0, variant_options: null, barcode: await claimBarcode(tx, input.barcode, old?.id),
      };
      productId = old
        ? await updateItem(tx, actor, old.id, product, second ? secondIds : [])
        : await insertItem(tx, product, input.is_unlimited ? 0 : input.stock, second);
      if (old && second === null && secondIds.length) {
        await tx.run(`UPDATE stock_batches SET unit_price = ?, updated_at = ? WHERE id IN (${secondIds.join(', ')})`, [input.price, utcNow()]);
      }
      if (old && second) {
        // Unchanged values are left alone, so several old prices do not become one
        if (savedSecond && (savedSecond.price !== second.price || savedSecond.cost !== second.cost)) {
          await tx.run(`UPDATE stock_batches SET unit_price = ?, unit_cost = ?, updated_at = ? WHERE id IN (${secondIds.join(', ')})`,
            [second.price, second.cost, utcNow()]);
        }
        if (second.add) {
          await changeStock(tx, {
            productId, quantity: second.add, type: 'manual_addition', reason: '2nd price stock', userId: actor.id, values: second,
          });
        }
      }
    }
    if (!id && input.inStore && !input.is_unlimited) {
      await tx.run('INSERT INTO warehouse_stock (product_id) SELECT id FROM products WHERE deleted = 0 AND COALESCE(has_variants, 0) = 0 AND (id = ?1 OR parent_id = ?1)', [productId]);
    }
    await logAction(tx, actor, id ? 'PRODUCT_EDIT' : 'PRODUCT_ADD', { type: 'product', id: productId, details: name });
    return productId;
  });
}

/** Hides the product and its variants. Past sales keep pointing at them. */
export async function deleteProduct(db: Database, actor: Actor, id: number): Promise<void> {
  requireInventory(actor);
  await db.write(async (tx) => {
    const row = await tx.get<{ name: string }>('SELECT name FROM products WHERE id = ? AND deleted = 0', [id]);
    if (!row) throw new Error('This product no longer exists.');
    if (await tx.get('SELECT 1 AS found FROM warehouse_stock w JOIN products p ON p.id = w.product_id WHERE w.quantity > 0 AND p.deleted = 0 AND (p.id = ?1 OR p.parent_id = ?1)', [id])) {
      throw new Error('The Store still has some of this product. Transfer it to the shop first, or correct its quantity there to 0.');
    }
    await tx.run(
      `UPDATE products SET is_active = 0, deleted = 1, barcode = NULL, updated_at = ?
       WHERE deleted = 0 AND (id = ? OR parent_id = ?)`, [utcNow(), id, id],
    );
    await logAction(tx, actor, 'PRODUCT_DELETE', { type: 'product', id, details: row.name });
  });
}

type Columns = Record<string, SqlValue>;

export async function insertProduct(tx: SqlDriver, columns: Columns): Promise<number> {
  const all: Columns = { ...columns, uuid: randomUUID(), updated_at: utcNow() };
  const names = Object.keys(all);
  const { lastInsertRowId } = await tx.run(
    `INSERT INTO products (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`, Object.values(all),
  );
  return lastInsertRowId;
}

export async function updateProduct(tx: SqlDriver, id: number, columns: Columns) {
  const all: Columns = { ...columns, updated_at: utcNow() };
  await tx.run(`UPDATE products SET ${Object.keys(all).map((n) => `${n} = ?`).join(', ')} WHERE id = ?`, [...Object.values(all), id]);
}

async function insertItem(tx: SqlDriver, columns: Columns & { price: number; cost: number }, stock: number, second?: SecondPrice | null) {
  const id = await insertProduct(tx, { ...columns, stock_quantity: round6(stock + (second?.add ?? 0)) });
  if (stock > 0) await addBatch(tx, id, stock, columns.cost, columns.price, OPENING_STOCK_TIME);
  // After the opening stock and before every delivery
  if (second?.add) await addBatch(tx, id, second.add, second.cost, second.price, OPENING_STOCK_TIME.replace(/0$/, '1'));
  return id;
}

async function updateItem(tx: SqlDriver, actor: Actor, id: number, columns: Columns & { price: number; cost: number }, keep: number[] = []) {
  const old = await tx.get<{ cost: number | null; price: number }>('SELECT cost, price FROM products WHERE id = ?', [id]);
  await updateProduct(tx, id, columns);
  if (old && old.cost !== columns.cost) {
    await tx.run(
      'INSERT INTO product_cost_history (product_id, old_cost, new_cost, changed_at, changed_by_user_id) VALUES (?, ?, ?, ?, ?)',
      [id, old.cost, columns.cost, utcNow(), actor.id],
    );
  }
  // Stock on hand takes a new price or cost too, so a sale uses it straight away. When neither
  // changed, each delivery keeps its own.
  for (const [column, before, after] of [['unit_price', old?.price, columns.price], ['unit_cost', old?.cost, columns.cost]] as const) {
    if (before === after) continue;
    await tx.run(
      `UPDATE stock_batches SET ${column} = ?, updated_at = ? WHERE product_id = ? AND quantity_remaining > 0 AND deleted = 0
         ${keep.length ? `AND id NOT IN (${keep.join(', ')})` : ''}`,
      [after, utcNow(), id],
    );
  }
  return id;
}

async function saveVariants(
  tx: SqlDriver, actor: Actor, parentId: number, name: string, shared: Columns, variants: VariantInput[],
) {
  const parent = await tx.get<{ uuid: string }>('SELECT uuid FROM products WHERE id = ?', [parentId]);
  const existing = (await tx.all<{ id: number }>('SELECT id FROM products WHERE parent_id = ? AND deleted = 0', [parentId]))
    .map((r) => r.id);
  const kept = variants.flatMap((v) => (v.id ? [v.id] : []));
  if (kept.some((id) => !existing.includes(id))) throw new Error('A variant does not belong to this product.');

  for (const id of existing.filter((e) => !kept.includes(e))) {
    if (await hasHistory(tx, id)) {
      await tx.run('UPDATE products SET is_active = 0, updated_at = ? WHERE id = ? AND is_active = 1', [utcNow(), id]);
    } else {
      await tx.run('UPDATE products SET is_active = 0, deleted = 1, barcode = NULL, updated_at = ? WHERE id = ?', [utcNow(), id]);
    }
  }
  // Release barcodes first, so two variants can swap theirs in one save
  for (const id of kept) await tx.run('UPDATE products SET barcode = NULL WHERE id = ?', [id]);

  for (const variant of variants) {
    const label = pathLabel(variant.path);
    const columns = {
      ...shared, name: `${name} - ${label}`, price: variant.price, cost: variant.cost,
      wholesale_price: variant.wholesale_price, min_stock_level: variant.min_stock_level,
      is_active: variant.is_active ? 1 : 0, parent_id: parentId, parent_uuid: parent!.uuid, variant_label: label,
      variant_attributes: JSON.stringify(Object.fromEntries(variant.path)),
      barcode: await claimBarcode(tx, variant.barcode, variant.id),
    };
    if (variant.id) await updateItem(tx, actor, variant.id, columns);
    else await insertItem(tx, columns, variant.stock);
  }
}

async function removeVariants(tx: SqlDriver, parentId: number) {
  const children = await tx.all<{ id: number }>('SELECT id FROM products WHERE parent_id = ? AND deleted = 0', [parentId]);
  for (const { id } of children) {
    if (await hasHistory(tx, id)) throw new Error('Some variants have stock or sales. Turn off the ones you no longer sell instead.');
  }
  await tx.run(
    'UPDATE products SET is_active = 0, deleted = 1, barcode = NULL, updated_at = ? WHERE parent_id = ? AND deleted = 0',
    [utcNow(), parentId],
  );
}

async function hasHistory(tx: SqlDriver, id: number): Promise<boolean> {
  return !!(await tx.get(
    `SELECT 1 AS found FROM products WHERE id = ?1 AND ABS(COALESCE(stock_quantity, 0)) > 0.0001
     UNION ALL SELECT 1 FROM warehouse_stock WHERE product_id = ?1 AND quantity > 0
     UNION ALL SELECT 1 FROM sale_items WHERE product_id = ?1
     UNION ALL SELECT 1 FROM stock_history WHERE product_id = ?1
     UNION ALL SELECT 1 FROM stock_receipts WHERE product_id = ?1 LIMIT 1`, [id],
  ));
}

/** Labels such as NB17 are kept exactly as scanned. */
export const isBarcode = (value: string) => /^[A-Za-z0-9./-]{1,30}$/.test(value);
export const BARCODE_RULE = 'A barcode can have up to 30 letters, digits and - . /';

/** Checks a barcode, or makes one ('479' + 10 digits, like the desktop) when it is empty. */
export async function claimBarcode(tx: SqlDriver, value: string, ownId?: number): Promise<string> {
  const typed = value.trim();
  if (typed && !isBarcode(typed)) throw new Error(BARCODE_RULE);
  for (;;) {
    const barcode = typed || `479${Array.from(getRandomBytes(10), (b) => b % 10).join('')}`;
    const other = await tx.get<{ id: number; name: string; used: number }>(
      'SELECT id, name, is_active = 1 OR (COALESCE(store_only, 0) = 1 AND deleted = 0) AS used FROM products WHERE barcode = ? AND id != ?', [barcode, ownId ?? 0],
    );
    if (!other) return barcode;
    if (!typed) continue;
    if (other.used) throw new Error(`Barcode ${barcode} is already used by ${other.name}.`);
    await tx.run('UPDATE products SET barcode = NULL WHERE id = ?', [other.id]);
    return barcode;
  }
}

export function checkItem(
  item: Pick<VariantInput, 'price' | 'cost' | 'wholesale_price' | 'min_stock_level' | 'stock'>, unit: string | null, label: string,
) {
  const numbers = [item.price, item.cost, item.wholesale_price, item.min_stock_level, item.stock];
  if (numbers.some((n) => !Number.isFinite(n) || n < 0)) throw new Error(`${label}: numbers cannot be negative.`);
  if (item.price <= 0) throw new Error(`${label}: enter a price greater than 0.`);
  if (!unit && !Number.isInteger(item.stock)) throw new Error(`${label}: stock must be a whole number, or choose a unit such as KG.`);
}

function checkVariants(variants: VariantInput[], unit: string | null) {
  if (!variants.length) throw new Error('Add at least one variant.');
  if (variants.length > MAX_VARIANTS) throw new Error(`A product can have at most ${MAX_VARIANTS} variants.`);
  const barcodes = variants.map((v) => v.barcode.trim()).filter(Boolean);
  if (new Set(barcodes).size !== barcodes.length) throw new Error('Two variants have the same barcode.');
  variants.forEach((v) => checkItem(v, unit, pathLabel(v.path)));
}

const isDate = (value: string) => {
  const date = new Date(`${value}T00:00:00Z`);
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
};
