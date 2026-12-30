import type { Database } from '@/db/database';
import { getAlerts } from '@/services/alerts';
import { addToCart, checkPrices, getPriceTiers, getSellable, listPopular, setLineDiscount } from '@/services/cart';
import { listPoints, saveCustomer, takeCreditPayment } from '@/services/customers';
import { exchangeItems, type ExchangeInput } from '@/services/exchange';
import { activateLicense, startTrial, verifyOwner } from '@/services/license';
import { defaultPermissions, type Actor } from '@/services/permissions';
import { saveProduct, type ProductInput } from '@/services/products';
import { billHtml } from '@/services/receipt';
import { getReport, reportCsv, REPORTS, type ReportKey } from '@/services/reports';
import { getReturnable, listReturns, returnItems } from '@/services/returns';
import { checkout, findSaleId, getBill, listCashiers, listSales, type CheckoutInput } from '@/services/sales';
import { loadSettings, saveSettings } from '@/services/settings';
import { getShiftSummary, startShift } from '@/services/shifts';
import { paySupplier, receiveStock, saveSupplier } from '@/services/suppliers';
import { localNow } from '@/services/time';
import { approve, login, resetPassword, saveUser, setUpShop } from '@/services/users';
import { createTestDb } from './testDb';

const today = localNow().slice(0, 10);
const days = { from: today, to: today };
const admin: Actor = { id: 1, username: 'owner', role: 'admin', permissions: defaultPermissions('admin') };
let cashier: Actor;
let db: Database;
let rice: number;
let oil: number;

const product = (over: Partial<ProductInput>) => saveProduct(db, admin, {
  name: 'Rice', barcode: '', category_id: null, tax_class_id: null, hsn_sac_code: '', price: 200, cost: 150, wholesale_price: 0, stock: 10, min_stock_level: 0,
  description: '', discount_type: 'none', discount_value: 0, is_unlimited: false, unit: null, expire_date: '', image_path: null, variants: null, ...over,
});
const lines = async (id: number, quantity: number) => addToCart([], (await getSellable(db, id))!, quantity, await getPriceTiers(db, id));
const sell = async (id: number, quantity: number, over: Partial<CheckoutInput> = {}, actor = admin) => checkout(db, actor, await loadSettings(db), {
  lines: await lines(id, quantity), orderType: null, table: null, orderNumber: null, billDiscount: null, waiveCharge: false,
  customer: { name: '', phone: '' }, payment: { method: 'cash', received: 1e6 }, ...over,
});
const one = async (sql: string) => Object.values((await db.get<Record<string, number>>(sql))!)[0];
const stock = (id: number) => one(`SELECT stock_quantity FROM products WHERE id = ${id}`);
const drawer = async () => (await getShiftSummary(db, await one('SELECT MAX(id) FROM shifts'))).expected_cash;

beforeEach(async () => {
  db = await createTestDb();
  await setUpShop(db, { shopName: 'Shop', restaurant: false, currencySymbol: 'Rs.', currencyCode: 'LKR', username: 'owner', password: 'secret1' });
  const permissions = { ...defaultPermissions('cashier'), can_apply_bill_discount: false, can_apply_item_discount: false };
  const id = await saveUser(db, admin, { username: 'kamal', full_name: 'Kamal', email: '', role: 'cashier', permissions, password: 'secret2' });
  cashier = { id, username: 'kamal', role: 'cashier', permissions };
  rice = await product({});
  oil = await product({ name: 'Oil', price: 500, cost: 400, stock: 4, min_stock_level: 4, barcode: '111' });
  await startShift(db, admin, 1000);
});

const swap = async (saleId: number, back: number, input: Partial<ExchangeInput>, actor = admin) => {
  const item = (await getReturnable(db, saleId)).lines[0].sale_item_id;
  return exchangeItems(db, actor, await loadSettings(db), saleId, { quantities: { [item]: back }, reason: 'Wrong item', lines: [], method: 'cash', reference: '', ...input });
};

test('exchange for something dearer: the customer pays only the difference', async () => {
  const sale = await sell(rice, 2);
  expect(await drawer()).toBe(1400);
  const done = await swap(sale, 1, { lines: await lines(oil, 1) });
  expect(done.toPay).toBe(300);
  expect([await stock(rice), await stock(oil)]).toEqual([9, 3]);
  expect(await drawer()).toBe(1700);
  const bill = (await getBill(db, done.saleId))!;
  expect(bill.total).toBe(500);
  expect(await listReturns(db, admin, { ...days, search: bill.invoice_number! })).toMatchObject([{ sale_id: sale, total: 200, notes: `Exchange for bill ${bill.invoice_number}. Wrong item` }]);
});

test('exchange for something cheaper, for the same goods, and paid by card', async () => {
  const sale = await sell(oil, 1);
  expect((await swap(sale, 1, { lines: await lines(rice, 1) })).toPay).toBe(-300);
  expect(await drawer()).toBe(1200);
  const all = await sell(oil, 4);
  // All four are sold, but the one that comes back can go out again
  const again = addToCart([], { ...(await getSellable(db, oil))!, stock: 1 }, 1, []);
  expect((await swap(all, 1, { lines: again })).toPay).toBe(0);
  expect(await stock(oil)).toBe(0);
  const before = await drawer();
  const small = await sell(rice, 1);
  await swap(small, 1, { lines: await lines(rice, 3), method: 'card' });
  expect(await drawer()).toBe(before + 200);
});

test('a refused exchange changes nothing', async () => {
  const sale = await sell(rice, 1);
  const state = async () => [await stock(rice), await stock(oil), await one('SELECT COUNT(*) FROM sales'), await one('SELECT COUNT(*) FROM sales_returns'), await drawer()];
  const before = await state();
  const tooMany = (await lines(oil, 1)).map((l) => ({ ...l, quantity: 99 }));
  await expect(swap(sale, 1, { lines: tooMany })).rejects.toThrow();
  await expect(swap(sale, 1, { lines: await lines(oil, 1), method: 'bank_transfer' })).rejects.toThrow('reference');
  await expect(swap(sale, 1, { lines: await lines(oil, 1), reason: ' ' })).rejects.toThrow('reason');
  await expect(swap(sale, 1, {})).rejects.toThrow('takes instead');
  await expect(swap(sale, 2, { lines: await lines(oil, 1) })).rejects.toThrow();
  await expect(swap(sale, 1, { lines: await lines(oil, 1) }, { ...cashier, permissions: { ...cashier.permissions, can_process_returns: false } })).rejects.toThrow('not allowed');
  expect(await state()).toEqual(before);
});

test('a discount needs a manager, whose approval is written down', async () => {
  await startShift(db, cashier, 0);
  const billDiscount = { type: 'flat' as const, value: 50 };
  await expect(sell(rice, 1, { billDiscount }, cashier)).rejects.toThrow('not allowed');
  await expect(approve(db, 'owner', 'bad', 'can_apply_bill_discount', 'Discount')).rejects.toThrow('Invalid');
  await expect(approve(db, 'kamal', 'secret2', 'can_apply_bill_discount', 'Discount')).rejects.toThrow('not allowed');
  const approvedBy = await approve(db, 'OWNER', 'secret1', 'can_apply_bill_discount', 'Discount');
  const id = await sell(rice, 1, { billDiscount, approvedBy }, cashier);
  expect(await db.get('SELECT total_amount, user_id FROM sales WHERE id = ?', [id])).toEqual({ total_amount: 150, user_id: cashier.id });
  const full = await lines(rice, 1);
  const cut = setLineDiscount(full, full[0].key, 'fixed', 10);
  await sell(rice, 1, { lines: cut, approvedBy }, cashier);
  expect((await db.all<{ action: string }>("SELECT action FROM audit_log WHERE action LIKE 'manager%' ORDER BY id")).map((r) => r.action))
    .toEqual(['manager_override_denied', 'manager_override_denied', 'manager_override_approved']);
});

test('five wrong passwords stop more tries for a while', async () => {
  for (let i = 0; i < 5; i++) await expect(approve(db, 'owner', 'bad', 'can_apply_bill_discount', 'x')).rejects.toThrow('Invalid');
  await expect(approve(db, 'owner', 'secret1', 'can_apply_bill_discount', 'x')).rejects.toThrow('Too many');
  const now = Date.now();
  const clock = jest.spyOn(Date, 'now').mockReturnValue(now + 31_000);
  await expect(approve(db, 'owner', 'secret1', 'can_apply_bill_discount', 'x')).resolves.toMatchObject({ id: 1 });
  clock.mockRestore();
});

test('one payment in several ways, for a customer and a supplier', async () => {
  const customer = await saveCustomer(db, admin, { name: 'Nimal', phone: '0771234567', email: '', address: '', notes: '' });
  await sell(rice, 2, { customer: { name: 'Nimal', phone: '0771234567' }, payment: { method: 'credit' } });
  const pay = (cash: number, card: number) => takeCreditPayment(db, admin, customer, { amount: 0, method: 'cash', notes: '', split: [{ method: 'cash', amount: cash }, { method: 'card', amount: card }] });
  await expect(pay(300, 200)).rejects.toThrow('more than');
  await expect(pay(0, 0)).rejects.toThrow('split');
  expect(await one('SELECT COUNT(*) FROM credit_payments')).toBe(0);
  await pay(100, 200);
  expect(await one('SELECT SUM(remaining_amount) FROM credit_bills')).toBe(100);
  expect(await drawer()).toBe(1100);

  const supplier = await saveSupplier(db, admin, { name: 'Lanka', contact_person: '', phone: '', email: '', address: '', notes: '' });
  await receiveStock(db, admin, { supplierId: supplier, lines: [{ productId: rice, name: 'Rice', quantity: 10, unitCost: 100, unitPrice: 200, lot: '', expiry: '' }], receivedOn: today, reference: '', notes: '',
    payment: { amount: 0, method: 'cash', chequeDate: '', notes: '', fromDrawer: false } });
  await paySupplier(db, admin, supplier, { amount: 0, method: 'cash', chequeDate: '', notes: '', fromDrawer: true, split: [{ method: 'cash', amount: 250 }, { method: 'bank_transfer', amount: 350 }] });
  expect(await one('SELECT SUM(remaining_amount) FROM supplier_credit_bills')).toBe(400);
  expect(await drawer()).toBe(850);
});

test('popular items, price check, finding a bill, and alerts', async () => {
  await product({ name: '100% Juice' });
  await sell(oil, 1);
  expect((await listPopular(db)).map((p) => p.name)).toEqual(['Oil']);
  expect((await checkPrices(db, '111')).map((p) => p.name)).toEqual(['Oil']);
  expect((await checkPrices(db, '%')).map((p) => p.name)).toEqual(['100% Juice']);
  const { invoice_number } = (await getBill(db, 1))!;
  expect(await findSaleId(db, ` ${invoice_number!.toLowerCase()} `)).toBe(1);
  expect(await findSaleId(db, 'nothing')).toBeFalsy();
  expect(await getAlerts(db, admin)).toEqual({ lowStock: 1, cheques: 0 });
  expect(await getAlerts(db, cashier)).toEqual({ lowStock: 0, cheques: 0 });
});

test('history of one cashier, and points of a customer', async () => {
  await saveSettings(db, admin, { loyalty_enabled: '1' });
  const customer = await saveCustomer(db, admin, { name: 'Nimal', phone: '0771234567', email: '', address: '', notes: '' });
  await startShift(db, cashier, 0);
  await sell(rice, 5, { customer: { name: 'Nimal', phone: '0771234567' } });
  await sell(oil, 1, {}, cashier);
  expect((await listCashiers(db)).length).toBe(2);
  const mine = await listSales(db, admin, { ...days, search: '', cashierId: cashier.id });
  expect(mine.rows).toHaveLength(1);
  expect(mine.totals.total).toBe(500);
  expect((await listPoints(db, customer)).length).toBe(1);
});

test('the new reports add up', async () => {
  await saveCustomer(db, admin, { name: 'Nimal', phone: '0771234567', email: '', address: '', notes: '' });
  const sale = await sell(rice, 3);
  await sell(oil, 1, { customer: { name: 'Nimal', phone: '0771234567' }, payment: { method: 'credit' } });
  const item = (await getReturnable(db, sale)).lines[0].sale_item_id;
  await returnItems(db, admin, sale, { quantities: { [item]: 1 }, method: 'cash', reason: 'Bad' });
  for (const key of Object.keys(REPORTS) as ReportKey[]) {
    const tables = await getReport(db, admin, key, days);
    for (const t of tables) {
      for (const r of [...t.rows, ...(t.total ? [t.total] : [])]) expect(r).toHaveLength(t.columns.length);
      if (t.chart !== undefined) expect(t.columns[t.chart].kind).not.toBe('text');
    }
    expect(reportCsv(key, tables)).not.toMatch(/undefined|NaN/);
  }
  const text = async (key: ReportKey) => JSON.stringify(await getReport(db, admin, key, days));
  expect(await text('owed')).toMatch(/Nimal.*500/);
  expect(await text('cashiers')).toMatch(/Owner.*1100/);
  await expect(getReport(db, cashier, 'cashiers', days)).rejects.toThrow('not allowed');
});

test('the bill shows the logo and its number as a barcode, and both can be turned off', async () => {
  const logo = 'data:image/png;base64,iVBORw0KGgo=';
  await sell(rice, 1);
  const bill = (await getBill(db, 1))!;
  const plain = await loadSettings(db);
  expect(billHtml(bill, plain)).not.toContain('<img');
  expect(billHtml(bill, plain)).toContain('<svg');
  // Bars must be two printer dots or more to scan well, and must fit between the edges of narrow paper (53 mm)
  const width = (html: string) => /viewBox="0 0 (\d+) 10"[^>]*width:([\d.]+)mm/.exec(html)!.slice(1).map(Number);
  const [units, mm] = width(billHtml({ ...bill, invoice_number: 'MPMM20261230-0001' }, { ...plain, bill_width: '32' }));
  expect(Math.round((mm * 384) / 53 / units)).toBe(2);
  expect(mm).toBeLessThanOrEqual(53);
  await saveSettings(db, admin, { bill_logo_image: logo, bill_barcode: '0' });
  const html = billHtml(bill, await loadSettings(db));
  expect(html).toContain(`src="${logo}"`);
  expect(html).not.toContain('<svg');
  await expect(saveSettings(db, admin, { bill_logo_image: 'x" onerror="alert(1)' })).rejects.toThrow();
  await expect(saveSettings(db, admin, { auto_signout: '-5' })).rejects.toThrow();
  await expect(saveSettings(db, admin, { theme_text: 'red;' })).rejects.toThrow();
});

test('a forgotten password: only with the license password', async () => {
  await startTrial(db);
  await expect(verifyOwner(db, 'pw')).rejects.toThrow('license account');
  const reply = (status: number, body: unknown) => ({ status, ok: status === 200, json: async () => body }) as Response;
  const server = jest.fn(async (_url: string, init: RequestInit) =>
    (JSON.parse(String(init.body)).password === 'pw' ? reply(200, { token: 't', license_expires_at: null, is_suspended: false }) : reply(401, { message: 'Invalid username or password.' })));
  globalThis.fetch = server as unknown as typeof fetch;
  await activateLicense(db, 'shop', 'pw', 'https://cloud.example');
  await expect(verifyOwner(db, 'bad')).rejects.toThrow('Invalid');
  await verifyOwner(db, 'pw');
  expect(JSON.parse(String(server.mock.lastCall![1].body))).toEqual({ username: 'shop', password: 'pw' });
  await expect(resetPassword(db, 'nobody', 'newpass1')).rejects.toThrow('no user');
  await expect(resetPassword(db, 'owner', '123')).rejects.toThrow();
  await resetPassword(db, 'Owner', 'newpass1');
  expect(await login(db, 'owner', 'secret1')).toBeNull();
  expect(await login(db, 'owner', 'newpass1')).toMatchObject({ id: 1 });
});
