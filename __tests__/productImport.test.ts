import type { Database } from '@/db/database';
import { defaultPermissions, type Actor } from '@/services/permissions';
import { importProducts, parseCsv, readImportFile } from '@/services/productImport';
import { getProduct, listProducts } from '@/services/products';
import { setUpShop } from '@/services/users';
import { createTestDb } from './testDb';

const admin: Actor = { id: 1, username: 'owner', role: 'admin', permissions: defaultPermissions('admin') };
let db: Database;
beforeEach(async () => {
  db = await createTestDb();
  await setUpShop(db, { shopName: 'S', restaurant: false, currencySymbol: 'Rs.', currencyCode: 'LKR', username: 'owner', password: 'secret1' });
});

const load = async (text: string, existing: 'skip' | 'update' = 'skip', variantsEnabled = true) => {
  const file = await readImportFile(db, text);
  expect(file.errors).toEqual([]);
  return importProducts(db, admin, file.rows, { existing, minStock: 7, variantsEnabled });
};
const only = async () => {
  const list = await listProducts(db);
  expect(list).toHaveLength(1);
  return (await getProduct(db, list[0].id))!;
};

test('reads quotes, line breaks, other separators and the Excel marker', () => {
  expect(parseCsv('\uFEFFa,b\r\n"x, ""y""\nz",2\r\n\r\n3,4')).toEqual([
    { line: 1, cells: ['a', 'b'] }, { line: 2, cells: ['x, "y"\nz', '2'] }, { line: 5, cells: ['3', '4'] },
  ]);
  expect(parseCsv('a;b\n1;2')[1].cells).toEqual(['1', '2']);
  expect(() => parseCsv('a,b\n"x,2')).toThrow('line 2');
});

test('adds products and categories; importing twice adds nothing', async () => {
  const csv = 'Name,Price,Cost,Stock,Category,HSN/SAC Code\nසීනි,"1,250.50",900,5,Dry,17\nSalt,80,,,dry,';
  expect(await load(csv)).toEqual({ added: 2, updated: 0, skipped: 0, errors: [] });
  const list = await listProducts(db);
  expect(list.map((p) => p.category)).toEqual(['Dry', 'Dry']);
  expect(await getProduct(db, list.find((p) => p.name === 'සීනි')!.id)).toMatchObject({
    price: 1250.5, cost: 900, stock: 5, min_stock_level: 7, hsn_sac_code: '17',
  });
  expect(await load(csv)).toMatchObject({ added: 0, skipped: 2 });
});

test('an update keeps values for blank cells and records the stock change', async () => {
  await load('name,price,cost,barcode,stock\nTea,100,60,123,5');
  expect(await load('name,price,cost,barcode,stock\nTea,120,,123,', 'update')).toMatchObject({ updated: 1 });
  expect(await only()).toMatchObject({ price: 120, cost: 60, stock: 5 });
  await load('name,price,barcode,stock\nTea,120,123,2', 'update');
  expect(await only()).toMatchObject({ stock: 2 });
  expect(await db.get('SELECT quantity_change AS q, reason FROM stock_history')).toMatchObject({ q: -3, reason: 'CSV import' });
  expect(await db.get('SELECT SUM(quantity_remaining) AS q FROM stock_batches')).toMatchObject({ q: 2 });
});

test('rows with the same name become variants of one product', async () => {
  const csv = 'name,price,stock,variant_options\nShirt,1000,4,Size=S\nShirt,1100,3,Size=XL; Color=Black';
  expect((await load(csv, 'skip', false)).errors[0]).toContain('variants');
  expect(await load(csv)).toMatchObject({ added: 2, errors: [] });
  expect(await load(`${csv}\nShirt,900,1,Size=M`, 'update')).toMatchObject({ added: 1, updated: 2, errors: [] });
  expect((await only()).variants!.map((v) => [v.price, v.stock])).toEqual([[1000, 4], [1100, 3], [900, 1]]);
});

test('reports bad rows by line and still imports the good ones', async () => {
  await expect(readImportFile(db, 'title,price\nA,1')).rejects.toThrow('name');
  await expect(readImportFile(db, 'name,price\n\uFFFD,1')).rejects.toThrow('UTF-8');
  const file = await readImportFile(db, 'name,price,barcode,tax_class,expire_date\nA,0,,,\nB,5,4.79E+12,,\nC,5,,GST9,\nD,5,,,31/12/2026\nE,5,,,');
  expect(file.errors.map((e) => e.slice(0, 6))).toEqual(['Line 2', 'Line 3', 'Line 4']);
  const result = await importProducts(db, admin, file.rows, { existing: 'skip', minStock: 0, variantsEnabled: true });
  expect(result).toMatchObject({ added: 1, errors: [expect.stringContaining('Line 5 (D)')] });
});
