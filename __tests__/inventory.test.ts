import type { Database } from '@/db/database';
import { deleteCategory, listCategories, saveCategory } from '@/services/categories';
import { defaultPermissions, type Actor } from '@/services/permissions';
import {
  deleteProduct, getProduct, listExpiring, listProducts, saveProduct, searchStockItems, type ProductInput, type VariantInput,
} from '@/services/products';
import { adjustStock, getStockHistory } from '@/services/stock';
import { deleteTaxClass, listTaxClasses, saveTaxClass } from '@/services/taxClasses';
import { setUpShop } from '@/services/users';
import { buildTree, combinations, parseTree, pathFromAttributes, pathLabel } from '@/services/variants';
import { deleteWastage, listWastage, saveWastage } from '@/services/wastage';
import { createTestDb } from './testDb';

const admin: Actor = { id: 1, username: 'owner', role: 'admin', permissions: defaultPermissions('admin') };
const cashier: Actor = { id: 1, username: 'c', role: 'cashier', permissions: defaultPermissions('cashier') };
const product = (over: Partial<ProductInput> = {}): ProductInput => ({
  name: 'Rice', barcode: '', category_id: null, tax_class_id: null, hsn_sac_code: '', price: 200, cost: 150,
  wholesale_price: 0, stock: 10, min_stock_level: 3, description: '', discount_type: 'none', discount_value: 0,
  is_unlimited: false, unit: null, expire_date: '', image_path: null, variants: null, ...over,
});
const variant = (path: VariantInput['path'], over: Partial<VariantInput> = {}): VariantInput => ({
  path, barcode: '', price: 100, cost: 60, wholesale_price: 0, min_stock_level: 0, stock: 0, is_active: true, ...over,
});

let db: Database;
beforeEach(async () => {
  db = await createTestDb();
  await setUpShop(db, { shopName: 'S', restaurant: true, currencySymbol: 'Rs.', currencyCode: 'LKR', username: 'owner', password: 'secret1' });
});

const stockOf = async (id: number) =>
  (await db.get<{ n: number }>('SELECT stock_quantity AS n FROM products WHERE id = ?', [id]))!.n;
/** The count, the batches and the history must always agree. */
const expectStock = async (id: number, expected: number, opening = 10) => {
  const batches = await db.get<{ n: number }>('SELECT COALESCE(SUM(quantity_remaining), 0) AS n FROM stock_batches WHERE product_id = ?', [id]);
  const history = await db.get<{ n: number }>('SELECT COALESCE(SUM(quantity_change), 0) AS n FROM stock_history WHERE product_id = ?', [id]);
  expect(await stockOf(id)).toBeCloseTo(expected, 6);
  expect(batches!.n).toBeCloseTo(expected, 6);
  expect(opening + history!.n).toBeCloseTo(expected, 6);
};

test('adds a product with opening stock and a made-up barcode', async () => {
  const id = await saveProduct(db, admin, product());
  await expectStock(id, 10);
  expect((await getProduct(db, id))!.barcode).toMatch(/^479\d{10}$/);
  expect((await listProducts(db, { search: 'ric' }))[0]).toMatchObject({ name: 'Rice', stock: 10, low: 0, variants: 0 });
});

test('editing keeps stock, logs the cost change and reprices stock on hand', async () => {
  const id = await saveProduct(db, admin, product());
  await saveProduct(db, admin, product({ price: 250, cost: 180, stock: 999, barcode: '123' }), id);
  await expectStock(id, 10);
  expect(await db.get('SELECT unit_price, unit_cost FROM stock_batches')).toEqual({ unit_price: 250, unit_cost: 180 });
  expect(await db.get('SELECT old_cost, new_cost FROM product_cost_history')).toEqual({ old_cost: 150, new_cost: 180 });
});

test('barcodes are unique, but a deleted product gives its barcode back', async () => {
  const id = await saveProduct(db, admin, product({ barcode: '555' }));
  await expect(saveProduct(db, admin, product({ name: 'Dhal', barcode: '555' }))).rejects.toThrow('used by Rice');
  await expect(saveProduct(db, admin, product({ barcode: 'a b' }))).rejects.toThrow('30 letters');
  await deleteProduct(db, admin, id);
  await saveProduct(db, admin, product({ name: 'Dhal', barcode: '555' }));
  expect((await listProducts(db)).map((p) => p.name)).toEqual(['Dhal']);
});

test('rejects bad values and users without permission', async () => {
  const save = (over: Partial<ProductInput>) => saveProduct(db, admin, product(over));
  await expect(save({ name: ' ' })).rejects.toThrow('product name');
  await expect(save({ price: 0 })).rejects.toThrow('greater than 0');
  await expect(save({ stock: 1.5 })).rejects.toThrow('whole number');
  await expect(save({ stock: 1.5, unit: 'KG' })).resolves.toBeGreaterThan(0);
  await expect(save({ expire_date: '2026-02-30' })).rejects.toThrow('YYYY-MM-DD');
  await expect(save({ discount_type: 'percentage', discount_value: 101 })).rejects.toThrow('100%');
  await expect(saveProduct(db, cashier, product())).rejects.toThrow('permission');
});

test('adjusting stock keeps batches in step and never goes below zero', async () => {
  const id = await saveProduct(db, admin, product());
  await adjustStock(db, admin, id, 'manual_addition', 5, 'Found');
  await adjustStock(db, admin, id, 'damage', 12, 'Broken');
  await expectStock(id, 3);
  await expect(adjustStock(db, admin, id, 'theft', 4, 'x')).rejects.toThrow('Only 3 in stock');
  await expect(adjustStock(db, admin, id, 'theft', 0.5, 'x')).rejects.toThrow('whole numbers');
  await expect(adjustStock(db, admin, id, 'theft', 1, ' ')).rejects.toThrow('reason');
  await expectStock(id, 3);
  expect((await getStockHistory(db, id))[0]).toMatchObject({ change_type: 'damage', quantity_change: -12, username: 'owner' });
  expect((await listProducts(db, { filter: 'low' })).map((p) => p.id)).toEqual([id]);
});

test('part quantities add up without drifting', async () => {
  const id = await saveProduct(db, admin, product({ unit: 'KG', stock: 0.3 }));
  for (let i = 0; i < 3; i += 1) await adjustStock(db, admin, id, 'manual_removal', 0.1, 'count');
  expect(await stockOf(id)).toBe(0);
});

test('unlimited products have no stock to change', async () => {
  const id = await saveProduct(db, admin, product({ is_unlimited: true }));
  expect(await stockOf(id)).toBe(0);
  await expect(adjustStock(db, admin, id, 'manual_addition', 1, 'x')).rejects.toThrow('unlimited');
  expect(await searchStockItems(db, 'rice')).toEqual([]);
});

test('wastage takes stock once, from the soonest-expiring batch, and can be undone exactly', async () => {
  const id = await saveProduct(db, admin, product());
  await adjustStock(db, admin, id, 'manual_addition', 5, 'New');
  await db.run("UPDATE stock_batches SET expire_date = '2026-01-01', unit_cost = 90 WHERE quantity_remaining = 5");
  const before = await db.all('SELECT id, quantity_remaining FROM stock_batches ORDER BY id');

  await saveWastage(db, admin, { productId: id, quantity: 6, reason: 'Expired', notes: 'fridge' });
  await expectStock(id, 9);
  const [row] = await listWastage(db);
  expect(row).toMatchObject({ product_name: 'Rice', quantity: 6, username: 'owner' });
  expect(row.cost).toBeCloseTo(5 * 90 + 150, 3);

  await saveWastage(db, admin, { productId: id, quantity: 2, reason: 'Damaged', notes: '' }, row.id);
  await expectStock(id, 13);
  await deleteWastage(db, admin, row.id);
  await expectStock(id, 15);
  expect(await db.all('SELECT id, quantity_remaining FROM stock_batches ORDER BY id')).toEqual(before);
  await expect(deleteWastage(db, admin, row.id)).rejects.toThrow('no longer exists');
});

test('a wastage edit that asks for too much changes nothing', async () => {
  const id = await saveProduct(db, admin, product());
  await saveWastage(db, admin, { productId: id, quantity: 4, reason: 'Spoiled', notes: '' });
  const [row] = await listWastage(db);
  await expect(saveWastage(db, admin, { productId: id, quantity: 11, reason: 'Spoiled', notes: '' }, row.id)).rejects.toThrow('Only 10');
  await expectStock(id, 6);
});

test('variants: create, edit, swap barcodes, remove', async () => {
  const paths = combinations([{ name: 'Size', values: 'S, M, s' }, { name: 'Color', values: 'Red' }]);
  expect(paths.map(pathLabel)).toEqual(['S / Red', 'M / Red']);
  const id = await saveProduct(db, admin, product({
    name: 'Shirt', variants: [variant(paths[0], { barcode: '1', stock: 4 }), variant(paths[1], { barcode: '2', price: 120 })],
  }));
  expect((await listProducts(db, { search: 'shirt - m' }))[0]).toMatchObject({ id, stock: 4, price: 100, max_price: 120, variants: 2, low: 1 });

  const saved = (await getProduct(db, id))!;
  const [small, medium] = saved.variants!;
  await saveProduct(db, admin, { ...saved, variants: [{ ...small, barcode: '2' }, { ...medium, barcode: '1' }] }, id);
  expect((await getProduct(db, id))!.variants!.map((v) => v.barcode)).toEqual(['2', '1']);
  await expectStock(small.id!, 4, 4);

  // S has stock, so it is only turned off. M has none, so it is deleted.
  await saveProduct(db, admin, { ...saved, variants: [variant([['Size', 'L']])] }, id);
  const after = (await getProduct(db, id))!.variants!;
  expect(after.map((v) => [pathLabel(v.path), v.is_active])).toEqual([['S / Red', false], ['L', true]]);
  await expect(saveProduct(db, admin, { ...saved, variants: null }, id)).rejects.toThrow('stock or sales');
});

test('a product with stock cannot be turned into a variant product', async () => {
  const id = await saveProduct(db, admin, product());
  await expect(saveProduct(db, admin, product({ variants: [variant([['Size', 'S']])] }), id)).rejects.toThrow('already has stock');
});

test('option trees match the desktop format, whatever the key order', () => {
  const tree = buildTree([[['Size', 'S']], [['Size', 'XL'], ['Color', 'Black']]]);
  expect(tree).toEqual({ name: 'Size', values: [{ value: 'S' }, { value: 'XL', sub: { name: 'Color', values: [{ value: 'Black' }] } }] });
  expect(pathLabel(pathFromAttributes(tree, { Color: 'Black', Size: 'XL' }))).toBe('XL / Black');
  expect(() => buildTree([[['Size', 'S']], [['Size', 'S']]])).toThrow('listed twice');
  expect(parseTree('[{"name":"Size","values":["S"]},{"name":"Color","values":["Red"]}]')).toEqual(
    { name: 'Size', values: [{ value: 'S', sub: { name: 'Color', values: [{ value: 'Red' }] } }] });
  expect(() => combinations([{ name: 'A', values: Array.from({ length: 101 }, (_, i) => i).join(',') }])).toThrow('at most 100');
});

test('lists stock that expires soon', async () => {
  const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
  await saveProduct(db, admin, product({ name: 'Milk', expire_date: day(5) }));
  await saveProduct(db, admin, product({ name: 'Honey', expire_date: day(90) }));
  await saveProduct(db, admin, product({ name: 'Salt' }));
  expect((await listExpiring(db)).map((b) => b.name)).toEqual(['Milk']);
});

test('categories and taxes in use cannot be deleted', async () => {
  await saveCategory(db, admin, 'Snacks');
  await expect(saveCategory(db, admin, 'snacks')).rejects.toThrow('already exists');
  const category = (await listCategories(db)).find((c) => c.name === 'Snacks')!;
  await saveTaxClass(db, admin, { name: 'VAT', rate: 18, split_mode: 'none', is_default: true });
  const [vat, none] = await listTaxClasses(db);
  expect([vat.name, vat.is_default, none.is_default]).toEqual(['VAT', 1, 0]);
  await expect(deleteTaxClass(db, admin, vat.id)).rejects.toThrow('default');

  const id = await saveProduct(db, admin, product({ category_id: category.id, tax_class_id: none.id }));
  await expect(deleteCategory(db, admin, category.id)).rejects.toThrow('1 product');
  await expect(deleteTaxClass(db, admin, none.id)).rejects.toThrow('1 product');
  await deleteProduct(db, admin, id);
  await deleteCategory(db, admin, category.id);
  await deleteTaxClass(db, admin, none.id);
  expect((await listTaxClasses(db)).map((t) => t.name)).toEqual(['VAT']);
});
