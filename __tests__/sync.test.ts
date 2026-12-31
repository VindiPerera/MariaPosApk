import type { Database } from '@/db/database';
import { listAccounts, saveEntry } from '@/services/bank';
import { addToCart, getPriceTiers, getSellable } from '@/services/cart';
import { getCredit, listDebtors, saveCustomer } from '@/services/customers';
import { listExpenses, saveExpense, saveExpenseCategory } from '@/services/expenses';
import { activateLicense } from '@/services/license';
import { defaultPermissions, type Actor } from '@/services/permissions';
import { getProduct, saveProduct, type ProductInput } from '@/services/products';
import { getReturnable, returnItems } from '@/services/returns';
import { checkout, getOtherSale, hasOtherSales, listSales, type Devices, type Payment } from '@/services/sales';
import { loadSettings } from '@/services/settings';
import { closeShift, startShift } from '@/services/shifts';
import { adjustStock } from '@/services/stock';
import { getDelivery, listDeliveries, listSuppliers, paySupplier, receiveStock, saveSupplier } from '@/services/suppliers';
import { acceptAccount, getChangedAccount, getSyncStatus, sync } from '@/services/sync';
import { listTaxClasses, saveTaxClass } from '@/services/taxClasses';
import { localNow } from '@/services/time';
import { hasUsers, listUsers, setUpShop } from '@/services/users';
import { describeSync } from '@/stores/sync';
import { FakeCloud } from './fakeCloud';
import { createTestDb } from './testDb';

jest.mock('@/db/open', () => ({ openDatabase: jest.fn(), switchDatabase: jest.fn() }));
const admin: Actor = { id: 1, username: 'owner', role: 'admin', permissions: defaultPermissions('admin') };
let cloud: FakeCloud;
let a: Database;
let b: Database;

async function phone(): Promise<Database> {
  const db = await createTestDb();
  await setUpShop(db, { shopName: 'Shop', restaurant: false, currencySymbol: 'Rs.', currencyCode: 'LKR', username: 'owner', password: 'secret1' });
  await activateLicense(db, 'shop', 'pw', 'https://cloud.example');
  await startShift(db, admin, 1000);
  return db;
}
beforeEach(async () => {
  cloud = new FakeCloud();
  globalThis.fetch = cloud.fetch as unknown as typeof fetch;
  [a, b] = [await phone(), await phone()];
});

const ok = async (db: Database) => { cloud.tick(); expect(await sync(db)).toMatchObject({ ok: true, message: 'Everything is up to date.' }); };
const product = (db: Database, over: Partial<ProductInput> = {}, id?: number) => saveProduct(db, admin, {
  name: 'Rice', barcode: '', category_id: null, tax_class_id: null, hsn_sac_code: '', price: 200, cost: 150,
  wholesale_price: 0, stock: 10, min_stock_level: 0, description: '', discount_type: 'none', discount_value: 0,
  is_unlimited: false, unit: null, expire_date: '', image_path: null, variants: null, ...over,
}, id);
const idOf = async (db: Database, name = 'Rice') => (await db.get<{ id: number }>('SELECT id FROM products WHERE name = ? AND deleted = 0', [name]))!.id;
const sell = async (db: Database, quantity: number, payment: Payment = { method: 'cash', received: 1e6 }, customer = { name: '', phone: '' }) => {
  const id = await idOf(db);
  return checkout(db, admin, await loadSettings(db), {
    lines: addToCart([], (await getSellable(db, id))!, quantity, await getPriceTiers(db, id)), orderType: null, table: null, orderNumber: null,
    billDiscount: null, waiveCharge: false, customer, payment,
  });
};
/** The stock, which the batches must add up to as well. */
const stock = async (db: Database, name = 'Rice') => {
  const row = await db.get<{ stock: number; held: number }>(
    `SELECT stock_quantity AS stock, (SELECT COALESCE(SUM(quantity_remaining), 0) FROM stock_batches WHERE product_id = p.id AND deleted = 0) AS held
     FROM products p WHERE name = ?`, [name]);
  expect(row!.held).toBe(Math.max(row!.stock, 0));
  return row!.stock;
};
const everywhere = async (expected: number) => {
  expect(Number(cloud.find('products', 'Rice').stock_quantity)).toBe(expected);
  expect([await stock(a), await stock(b)]).toEqual([expected, expected]);
};

test('stock is right everywhere after a first sync with old sales, and after both phones sell', async () => {
  await product(a);
  await sell(a, 2);
  await adjustStock(a, admin, await idOf(a), 'damage', 1, 'Broken');
  await ok(a);
  await ok(b);
  await everywhere(7);
  await sell(a, 3);
  await sell(b, 2);
  for (const db of [a, b, a]) await ok(db);
  await everywhere(2);
  // Nothing changes when there is nothing new
  for (const db of [a, b, a, b]) await ok(db);
  await everywhere(2);
  await sell(a, 2);
  await sell(b, 1);
  for (const db of [a, b, a]) await ok(db);
  await everywhere(-1);
  await adjustStock(b, admin, await idOf(b), 'manual_addition', 6, 'Found');
  for (const db of [b, a]) await ok(db);
  expect(await stock(a)).toBe(5);
});

test('a sale made while another phone is downloading is counted once', async () => {
  await product(a);
  await ok(a);
  let extra = true;
  cloud.before = (path) => {
    if (path !== 'products/changes' || !extra) return;
    extra = false;
    cloud.push({ stock_history: [{ uuid: 'mid-sale', product_uuid: cloud.find('products', 'Rice').uuid, quantity_change: -4, change_type: 'sale', reason: 'x', updated_at: '2026-01-01T00:00:00', deleted: 0 }] });
  };
  await ok(b);
  expect(await stock(b)).toBe(6);
  await ok(b);
  expect(await stock(b)).toBe(6);
  await ok(a);
  await everywhere(6);
});

test('selling does not undo a price changed on another device', async () => {
  await product(a);
  await ok(a);
  await ok(b);
  const later = new Date(Date.now() + 5000).toISOString().slice(0, 19);
  Object.assign(cloud.find('products', 'Rice'), { price: 250, updated_at: later, synced: cloud.now() });
  await sell(a, 1);
  await ok(a);
  expect(Number(cloud.find('products', 'Rice').price)).toBe(250);
  expect(await getProduct(a, await idOf(a))).toMatchObject({ price: 250, stock: 9 });
  // Stock on the shelf is sold at the new price
  expect(await getPriceTiers(a, await idOf(a))).toEqual([{ quantity: 9, price: 250 }]);
});

test('variants, categories, deletes and a barcode used twice', async () => {
  await a.run("INSERT INTO categories (name, uuid) VALUES ('Shirts', 'c1')");
  const category = (await a.get<{ id: number }>("SELECT id FROM categories WHERE name = 'Shirts'"))!.id;
  const variant = { barcode: '', price: 500, cost: 300, wholesale_price: 0, min_stock_level: 0, stock: 4, is_active: true };
  await product(a, { name: 'Shirt', category_id: category, variants: [{ ...variant, path: [['Size', 'S']] }, { ...variant, path: [['Size', 'M']], stock: 0 }] });
  await product(a, { barcode: '111' });
  await product(b, { name: 'Sugar', barcode: '111' });
  await ok(a);
  await ok(b);
  const shirt = await getProduct(b, await idOf(b, 'Shirt'));
  expect(shirt!.variants!.map((v) => [v.path, v.stock])).toEqual([[[['Size', 'S']], 4], [[['Size', 'M']], 0]]);
  expect(await b.get("SELECT c.name FROM products p JOIN categories c ON c.id = p.category_id WHERE p.name = 'Shirt'")).toEqual({ name: 'Shirts' });
  expect(await b.get("SELECT barcode FROM products WHERE name = 'Rice'")).toEqual({ barcode: null });
  const row = cloud.find('products', 'Rice');
  Object.assign(row, { deleted: true, updated_at: '2031-01-01T00:00:00', synced: cloud.now() });
  await ok(a);
  expect(await a.get("SELECT is_active, deleted FROM products WHERE name = 'Rice'")).toEqual({ is_active: 0, deleted: 1 });
});

test('deliveries, supplier bills and payments', async () => {
  const id = await product(a, { stock: 0 });
  const supplierId = await saveSupplier(a, admin, { name: 'Lanka', contact_person: '', phone: '077', email: '', address: '', notes: '' });
  const pay = { amount: 100, method: 'cash' as const, chequeDate: '', notes: '', fromDrawer: false };
  await receiveStock(a, admin, {
    supplierId, receivedOn: localNow().slice(0, 10), reference: 'INV1', notes: '', payment: pay,
    lines: [{ productId: id, name: 'Rice', quantity: 5, unitCost: 160, unitPrice: 220, lot: '', expiry: '' }],
  });
  await sell(a, 1);
  await ok(a);
  await ok(b);
  await everywhere(4);
  const delivery = (await listDeliveries(b))[0];
  expect(delivery).toMatchObject({ supplier: 'Lanka', total: 800, owed: 700, reference_number: 'INV1' });
  expect((await getDelivery(b, delivery.batch_id)).lines).toHaveLength(1);

  await paySupplier(a, admin, supplierId, { ...pay, amount: 300 });
  await receiveStock(a, admin, {
    supplierId, receivedOn: localNow().slice(0, 10), reference: '', notes: '', payment: { ...pay, amount: 0 },
    lines: [{ productId: id, name: 'Rice', quantity: 10, unitCost: 170, unitPrice: 230, lot: '', expiry: '' }],
  });
  await a.run("UPDATE supplier_credit_bills SET updated_at = '2031-01-01T00:00:00' WHERE remaining_amount = 400");
  await a.run("UPDATE products SET updated_at = '2031-01-01T00:00:00'");
  await ok(a);
  await ok(b);
  await everywhere(14);
  expect((await listSuppliers(b))[0].owed).toBe(400 + 1700);
  expect(await getProduct(b, await idOf(b))).toMatchObject({ cost: 170, price: 230 });
  expect(await b.get('SELECT amount, notes FROM supplier_credit_payments')).toEqual({ amount: 300, notes: '(other device: owner)' });
  expect((await listUsers(b)).map((u) => u.username)).toEqual(['owner']);
  expect(await hasUsers(b)).toBe(true);
});

test('customers, credit paid in the cloud, taxes, expenses and bank', async () => {
  await product(a);
  await saveCustomer(a, admin, { name: 'Nimal', phone: '0771234567', email: '', address: '', notes: '' });
  await sell(a, 2, { method: 'credit' }, { name: 'Nimal', phone: '0771234567' });
  await saveTaxClass(a, admin, { name: 'VAT', rate: 18, split_mode: 'none', is_default: true });
  await saveExpenseCategory(a, admin, 'Rent');
  await saveExpenseCategory(b, admin, 'Rent');
  const category = (await a.get<{ id: number }>("SELECT id FROM expense_categories WHERE name = 'Rent'"))!.id;
  const today = localNow().slice(0, 10);
  await saveExpense(a, admin, { categoryId: category, description: 'Shop rent', amount: 500.5, date: today, notes: '' });
  const cash = (await listAccounts(a))[0];
  await saveEntry(a, admin, cash.id, { type: 'deposit', amount: 50, day: today, reference: '', description: '' });
  await ok(a);
  await ok(b);
  expect((await listTaxClasses(b)).map((t) => [t.name, t.is_default])).toEqual([['VAT', 1], ['No Tax', 0]]);
  expect((await listExpenses(b, { from: today, to: today })).rows.map((e) => [e.description, e.amount])).toEqual([['Shop rent', 500.5]]);
  expect(await b.get("SELECT c.name FROM expenses e JOIN expense_categories c ON c.id = e.category_id")).toEqual({ name: 'Rent (2)' });
  expect((await listAccounts(b)).map((x) => [x.name, x.balance])).toEqual([['Cash in Hand', (await listAccounts(a))[0].balance]]);
  expect(await b.get("SELECT COUNT(*) AS n FROM customers WHERE name = 'Nimal'")).toEqual({ n: 1 });
  expect(await listDebtors(b)).toEqual([]);

  const bill = cloud.rows('customer_credit_bills')[0];
  Object.assign(bill, { paid_amount: '150.50', remaining_amount: '249.50', status: 'partial', updated_at: '2031-01-01T00:00:00', synced: cloud.now() });
  cloud.push({ stock_history: [], customer_credit_payments: [{ uuid: 'cp1', credit_bill_uuid: bill.uuid, amount: 150.5, payment_method: 'cash', notes: null, cashier: 'web', updated_at: '2026-01-01T00:00:00' }] });
  await ok(a);
  const nimal = (await a.get<{ id: number }>("SELECT id FROM customers WHERE name = 'Nimal'"))!.id;
  const credit = await getCredit(a, nimal);
  expect(credit.owed).toBe(249.5);
  expect(credit.payments).toMatchObject([{ amount: 150.5, notes: '(other device: web)' }]);
});

test('sales, returns and shifts go up as the desktop sends them; old bills are not texted', async () => {
  await product(a);
  const first = await sell(a, 1, undefined, { name: 'Nimal', phone: '0771111111' });
  await a.run("UPDATE sales SET sale_date = datetime('now', 'localtime', '-3 days') WHERE id = ?", [first]);
  const second = await sell(a, 2, undefined, { name: 'Kamal', phone: '0772222222' });
  const { lines, invoice_number } = await getReturnable(a, second);
  await returnItems(a, admin, second, { quantities: { [lines[0].sale_item_id]: 1 }, method: 'cash', reason: 'Bad' });
  await closeShift(a, admin, 1390, '');
  await ok(a);
  expect(cloud.texts).toEqual([invoice_number]);
  const sales = [...cloud.sales.values()];
  expect(sales.map((s) => [s.total_amount, s.cost_amount, s.payment_method, s.customer_phone])).toEqual([
    [200, 150, 'cash', '0771111111'], [400, 300, 'cash', '0772222222'], [-200, -150, 'cash_return', null],
  ]);
  expect(cloud.rows('sale_items').reduce((sum, i) => sum + Number(i.quantity), 0)).toBe(2);
  expect(cloud.rows('shift_sessions')).toMatchObject([{ cashier: 'owner', total_sales: 600, cash_sales: 600, till_amount: 800, entered_cash: 1390, cash_short_over: -10 }]);
  expect(await loadSettings(a)).toMatchObject({ sms_enabled: '1', sms_credits_remaining: '7' });
});

test('large data is split, with products before the changes to their stock', async () => {
  for (let i = 0; i < 450; i += 1) {
    await a.run("INSERT INTO products (name, price, stock_quantity, uuid, updated_at) VALUES (?, 1, 0, ?, '2026-01-01T00:00:00')", [`P${i}`, `p${i}`]);
  }
  await product(a);
  await sell(a, 4);
  await ok(a);
  expect(cloud.bodies.length).toBeGreaterThan(1);
  expect(Number(cloud.find('products', 'Rice').stock_quantity)).toBe(6);
  await ok(b);
  expect(await stock(b)).toBe(6);
});

test('no internet, a failure halfway and another account', async () => {
  await product(a);
  await sell(a, 1);
  cloud.down = true;
  expect(await sync(a)).toMatchObject({ ok: false, message: 'Cannot reach the cloud. Check your internet connection.', lastOk: '' });
  cloud.down = false;
  // The upload works, the download breaks: the next try must repeat neither the sale nor its stock
  cloud.before = (path) => { if (path === 'expenses/changes') throw new Error('cut off'); };
  expect(await sync(a)).toMatchObject({ ok: false });
  cloud.before = () => undefined;
  await ok(a);
  expect(Number(cloud.find('products', 'Rice').stock_quantity)).toBe(9);
  expect((await getSyncStatus(a))!.ok).toBe(true);
  // Two at once are the same run
  const before = cloud.bodies.length;
  await Promise.all([sync(a), sync(a)]);
  expect(cloud.bodies.length).toBe(before + 1);

  await activateLicense(a, 'other', 'pw', 'https://cloud.example');
  expect(await getChangedAccount(a)).toEqual({ from: 'shop', to: 'other' });
  expect(await sync(a)).toMatchObject({ ok: false });
  await acceptAccount(a);
  await ok(a);
});

test('one list that fails does not stop the others, and is downloaded later from where it stopped', async () => {
  await product(a);
  await saveCustomer(a, admin, { name: 'Nimal', phone: '0771234567', email: '', address: '', notes: '' });
  await saveSupplier(a, admin, { name: 'Lanka', contact_person: '', phone: '', email: '', address: '', notes: '' });
  await ok(a);
  let broken = 'customers/changes';
  globalThis.fetch = (async (url: string, init: RequestInit) => (broken && url.includes(broken)
    ? { status: 500, ok: false, json: async () => ({}) } : cloud.fetch(url, init))) as unknown as typeof fetch;
  cloud.tick();
  const status = await sync(b);
  expect(status).toMatchObject({ ok: false, steps: { push: 'ok', products: 'ok', supplier_credit_bills: 'ok', bank_entries: 'ok' } });
  expect(status.steps!.customers).toContain('500');
  expect(status.steps!.customer_credit_bills).toContain('Waits');
  expect(describeSync(status)).toContain('Needs attention');
  expect(await stock(b)).toBe(10);
  expect((await listSuppliers(b)).map((x) => x.name)).toEqual(['Lanka']);
  const customers = () => b.get('SELECT COUNT(*) AS n FROM customers');
  expect(await customers()).toEqual({ n: 0 });
  for (let i = 0; i < 5; i += 1) { cloud.tick(); await sync(b); }
  broken = '';
  await ok(b);
  expect(await customers()).toEqual({ n: 1 });
  // Without products nothing is saved, because stock depends on them
  await sell(a, 1);
  await ok(a);
  broken = 'products/changes';
  expect(await sync(b)).toMatchObject({ ok: false, steps: { push: 'ok' } });
  expect(await stock(b)).toBe(10);
  broken = '';
  await ok(b);
  await everywhere(9);
});

test('the sync line says how long ago, and what is wrong', () => {
  const at = '2026-12-30 10:00:00';
  const now = new Date('2026-12-30T10:00:20').getTime();
  const good = { at, lastOk: at, ok: true, message: '', steps: { push: 'ok' } };
  expect(describeSync(good, now)).toBe('Last synced just now');
  expect(describeSync(good, now + 5 * 60_000)).toBe('Last synced 5 min ago');
  expect(describeSync(good, now + 30 * 60_000)).toContain('Check the internet');
  expect(describeSync({ ...good, ok: false, message: 'No internet', steps: { push: 'No internet' } }, now)).toBe('Not synced: No internet');
});

/** Another device's upload that started at `started` and is finished only now. */
const finishUpload = (started: string, body: Record<string, unknown>) => {
  const known = new Set(Object.values(cloud.tables).flatMap((t) => [...t.keys()]));
  cloud.push({ stock_history: [], ...body });
  for (const table of Object.values(cloud.tables)) for (const [key, row] of table) if (!known.has(key)) row.synced = started;
};
const change = (uuid: string, quantity: number) => ({
  uuid, product_uuid: cloud.find('products', 'Rice').uuid, quantity_change: quantity, change_type: 'sale', reason: 'x', updated_at: '2026-01-01T00:00:00', deleted: 0,
});

test('a row that could not be saved is downloaded again, and stock is still counted once', async () => {
  await product(a);
  await ok(a);
  await ok(b);
  await saveSupplier(a, admin, { name: 'Lanka', contact_person: '', phone: '', email: '', address: '', notes: '' });
  await sell(a, 3);
  await ok(a);
  await b.run("CREATE TRIGGER broken BEFORE INSERT ON suppliers BEGIN SELECT RAISE(ABORT, 'x'); END");
  for (let i = 0; i < 2; i += 1) {
    for (let s = 0; s < 400; s += 1) cloud.tick(); // longer than the overlap
    const status = await sync(b);
    expect(status).toMatchObject({ ok: false, steps: { push: 'ok', suppliers: '1 could not be saved.', products: 'ok' } });
    expect(status.message).toContain('try again');
    expect(await stock(b)).toBe(7);
  }
  await b.run('DROP TRIGGER broken');
  await ok(b);
  expect((await listSuppliers(b)).map((s) => s.name)).toEqual(['Lanka']);
  await ok(b);
  await everywhere(7);
});

test('a new product that could not be saved arrives later with the right stock', async () => {
  await product(a);
  await b.run("CREATE TRIGGER broken BEFORE INSERT ON products BEGIN SELECT RAISE(ABORT, 'x'); END");
  await ok(a);
  cloud.tick();
  expect(await sync(b)).toMatchObject({ ok: false });
  await sell(a, 2);
  await ok(a);
  await b.run('DROP TRIGGER broken');
  for (const db of [b, a, b]) await ok(db);
  await everywhere(8);
});

test('a slow upload that finishes after the download is not missed', async () => {
  await product(a);
  await ok(a);
  await ok(b);
  const started = cloud.now();
  for (let i = 0; i < 60; i += 1) cloud.tick();
  await ok(b);
  finishUpload(started, { stock_history: [change('slow', -3)] });
  for (const db of [b, a, b]) await ok(db);
  await everywhere(7);
});

test('a slow upload that finishes while a new product is being read is counted once', async () => {
  await product(a);
  await ok(a);
  const started = cloud.now();
  for (let i = 0; i < 60; i += 1) cloud.tick();
  let waiting = true;
  cloud.before = (path) => {
    if (path !== 'products/changes' || !waiting) return;
    waiting = false;
    finishUpload(started, { stock_history: [change('slow', -4)] });
  };
  for (const db of [b, b, a]) await ok(db);
  await everywhere(6);
});

test('the update downloads everything once more, so a change missed by an older version arrives', async () => {
  await product(a);
  await ok(a);
  await ok(b);
  const old = cloud.now();
  for (let i = 0; i < 1000; i += 1) cloud.tick();
  finishUpload(old, { stock_history: [change('missed', -3)] });
  // As an older version left it: only the old marker
  await b.run("DELETE FROM app_settings WHERE key IN ('cloud_pull_time', 'cloud_pull_late')");
  await b.run("INSERT INTO app_settings (key, value) VALUES ('cloud_pull_watermark', ?)", [cloud.now()]);
  await ok(b);
  await ok(b);
  expect(await stock(b)).toBe(7);
});

const history = async (db: Database, devices: Devices, actor = admin, search = '') => {
  const today = localNow().slice(0, 10);
  return listSales(db, actor, { from: today, to: today, search, devices });
};

test('sales of other devices show in the history and change nothing else on this phone', async () => {
  await product(a);
  await ok(a);
  await ok(b);
  await sell(a, 2, undefined, { name: 'Nimal', phone: '0771234567' });
  const second = await sell(a, 1);
  await returnItems(a, admin, second, { quantities: { [(await getReturnable(a, second)).lines[0].sale_item_id]: 1 }, method: 'cash', reason: 'Bad' });
  await sell(b, 3);
  cloud.salesPage = 2; // more than one page
  for (const db of [a, b, a, b]) await ok(db);

  const mine = await history(b, 'this');
  expect(mine).toMatchObject({ rows: [{ total_amount: 600 }], totals: { count: 1, total: 600, refunded: 0 } });
  const others = await history(b, 'others');
  expect(others.totals).toEqual({ count: 2, total: 600, refunded: 200 });
  expect(others.rows.map((r) => [r.id, r.total_amount]).sort()).toEqual([[null, -200], [null, 200], [null, 400]]);
  expect((await history(b, 'all')).totals).toEqual({ count: 3, total: 1200, refunded: 200 });
  const nimal = (await history(b, 'all', admin, 'Nimal')).rows[0];
  expect(await getOtherSale(b, nimal.invoice_number)).toMatchObject({ customer_phone: '0771234567', cashier: 'owner', items: [{ product_name: 'Rice', quantity: 2, unit_price: 200 }] });
  // Its own sales are not shown twice, and nothing of the others is sent back or counted
  expect((await history(a, 'others')).totals).toMatchObject({ count: 1, total: 600 });
  expect(await b.get('SELECT COUNT(*) AS n FROM sales')).toEqual({ n: 1 });
  expect(cloud.sales.size).toBe(4);
  await everywhere(5);

  // Someone who may not see reports finds another device's bill only by its full number
  const cashier: Actor = { id: 1, username: 'owner', role: 'cashier', permissions: { ...defaultPermissions('cashier'), can_view_reports: false } };
  expect((await history(b, 'others', cashier)).rows).toEqual([]);
  expect((await history(b, 'others', cashier, nimal.invoice_number)).rows).toHaveLength(1);

  await acceptAccount(b);
  expect(await hasOtherSales(b)).toBe(false);
  await ok(b);
  expect((await history(b, 'others')).rows).toHaveLength(3);
});

test('a phone that lost its data gets its own old sales back to look at', async () => {
  await product(a);
  await sell(a, 2);
  await ok(a);
  const fresh = await phone();
  await ok(fresh);
  expect((await history(fresh, 'all')).totals).toEqual({ count: 1, total: 400, refunded: 0 });
});

test('a sales download that is cut off goes on where it stopped, and an old panel gives no warning', async () => {
  await product(a);
  for (let i = 0; i < 5; i += 1) await sell(a, 1);
  await ok(a);
  cloud.oldPanel = true;
  cloud.tick();
  const status = await sync(b);
  expect(status).toMatchObject({ ok: true, steps: { products: 'ok' } });
  expect(status.steps!.sales).toContain('must be updated');
  cloud.oldPanel = false;
  cloud.salesPage = 2;
  let pages = 0;
  cloud.before = (path) => { if (path === 'sales/changes' && (pages += 1) === 2) throw new Error('cut off'); };
  cloud.tick();
  expect(await sync(b)).toMatchObject({ ok: false });
  expect((await history(b, 'others')).rows).toHaveLength(2);
  await ok(b);
  expect((await history(b, 'others')).rows).toHaveLength(5);
  expect(pages).toBe(4); // the first page was not read again
});
