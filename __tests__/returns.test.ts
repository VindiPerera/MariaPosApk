import type { Database } from '@/db/database';
import { addToCart, getPriceTiers, getSellable, type CartLine } from '@/services/cart';
import { defaultPermissions, type Actor } from '@/services/permissions';
import { saveProduct, type ProductInput } from '@/services/products';
import { returnHtml, shiftHtml } from '@/services/receipt';
import { getRefund, getReturnable, getReturnSlip, listReturnsOfSale, returnItems, revertBill, type RefundMethod } from '@/services/returns';
import { checkout, listSales, type CheckoutInput } from '@/services/sales';
import { loadSettings, saveSettings, type Settings } from '@/services/settings';
import { addTillEntry, closeShift, getShiftSummary, listShifts, listTillEntries, startShift } from '@/services/shifts';
import { saveTaxClass } from '@/services/taxClasses';
import { saveUser, setUpShop } from '@/services/users';
import { createTestDb } from './testDb';

const admin: Actor = { id: 1, username: 'owner', role: 'admin', permissions: defaultPermissions('admin') };
let cashier: Actor;
let db: Database;
let settings: Settings;
beforeEach(async () => {
  db = await createTestDb();
  await setUpShop(db, { shopName: 'Shop', restaurant: true, currencySymbol: 'Rs.', currencyCode: 'LKR', username: 'owner', password: 'secret1' });
  await saveSettings(db, admin, { service_charge_enabled: '1', service_charge_value: '10' });
  settings = await loadSettings(db);
  const id = await saveUser(db, admin, {
    username: 'kamal', full_name: 'Kamal', email: '', role: 'cashier', permissions: defaultPermissions('cashier'), password: 'secret1',
  } as Parameters<typeof saveUser>[2]);
  cashier = { id, username: 'kamal', role: 'cashier', permissions: defaultPermissions('cashier') };
  await startShift(db, admin, 1000);
});

const product = (over: Partial<ProductInput> = {}) => saveProduct(db, admin, {
  name: 'Rice', barcode: '', category_id: null, tax_class_id: null, hsn_sac_code: '', price: 200, cost: 150,
  wholesale_price: 0, stock: 10, min_stock_level: 0, description: '', discount_type: 'none', discount_value: 0,
  is_unlimited: false, unit: null, expire_date: '', image_path: null, variants: null, ...over,
});
const add = async (lines: CartLine[], id: number, quantity = 1) =>
  addToCart(lines, (await getSellable(db, id))!, quantity, await getPriceTiers(db, id));
const sell = (lines: CartLine[], over: Partial<CheckoutInput> = {}, actor = admin) => checkout(db, actor, settings, {
  lines, orderType: null, table: null, orderNumber: null, billDiscount: null, waiveCharge: false,
  customer: { name: '', phone: '' }, payment: { method: 'cash', received: 1e6 }, ...over,
});
const give = async (saleId: number, quantities: number[], method: RefundMethod = 'cash', actor = admin) => {
  const { lines } = await getReturnable(db, saleId);
  return returnItems(db, actor, saleId, { quantities: Object.fromEntries(lines.map((l, i) => [l.sale_item_id, quantities[i] ?? 0])), method, reason: 'Broken' });
};
const one = async <T>(sql: string) => (await db.get<T>(sql))!;
const expectStock = async (id: number, expected: number) => {
  expect(await one(`SELECT stock_quantity AS n FROM products WHERE id = ${id}`)).toEqual({ n: expected });
  expect(await one(`SELECT SUM(quantity_remaining) AS n FROM stock_batches WHERE product_id = ${id}`)).toEqual({ n: expected });
  expect(await one(`SELECT 10 + COALESCE(SUM(quantity_change), 0) AS n FROM stock_history WHERE product_id = ${id}`)).toEqual({ n: expected });
};

test('a partial return restocks the same batches and cannot be repeated', async () => {
  const id = await product();
  const saleId = await sell(await add([], id, 3));
  const slip = await getReturnSlip(db, await give(saleId, [2]));
  expect(slip).toMatchObject({ total: 400, pay_out: 400, items: [{ quantity: 2, amount: 400 }] });
  await expectStock(id, 9);
  expect(await one('SELECT COUNT(*) AS n FROM stock_batches')).toEqual({ n: 1 });
  await expect(give(saleId, [2])).rejects.toThrow('1 can still');
  await expect(give(saleId, [0.5])).rejects.toThrow('whole');
  await expect(give(saleId, [-1])).rejects.toThrow();
  await expect(give(saleId, [0])).rejects.toThrow('Choose');
  const second = await getReturnSlip(db, await give(saleId, [1]));
  expect(second.return_number.slice(-4)).toBe('0002');
  await expectStock(id, 10);
  expect(await listReturnsOfSale(db, saleId)).toHaveLength(2);
});

test('the refund is what was really paid: item discount, tax and bill discount, without charges', async () => {
  await saveTaxClass(db, admin, { name: 'VAT', rate: 10, split_mode: 'none', is_default: true });
  const a = await product({ discount_type: 'percentage', discount_value: 10 }); // 180 + 18 tax = 198
  const b = await product({ name: 'Tea', price: 100 }); // 100 + 10 tax = 110
  const lines = await add(await add([], a, 1), b, 1); // 308
  const saleId = await sell(lines, { orderType: 'dine_in', billDiscount: { type: 'pct', value: 50 } }); // 154 + 30.80 service
  const bill = await getReturnable(db, saleId);
  expect(bill).toMatchObject({ total: 184.8, charges: 30.8 });
  expect(bill.share).toBeCloseTo(0.5, 6);
  expect(getRefund(bill, { [bill.lines[0].sale_item_id]: 1 }).total).toBe(99);
  await give(saleId, [1, 0]);
  await give(saleId, [0, 1]);
  expect(await one('SELECT SUM(total_refund_amount) AS n FROM sales_returns')).toEqual({ n: 154 });
});

test('goods bought on credit first lower what is owed', async () => {
  const id = await product();
  const saleId = await sell(await add([], id, 3), { payment: { method: 'credit' }, customer: { name: 'Nimal', phone: '1' } });
  await db.run('UPDATE credit_bills SET paid_amount = 300, remaining_amount = 300');
  expect(await getReturnSlip(db, await give(saleId, [1]))).toMatchObject({ total: 200, pay_out: 0 });
  expect(await one('SELECT total_amount AS t, remaining_amount AS r FROM credit_bills')).toEqual({ t: 400, r: 100 });
  expect(await getReturnSlip(db, await give(saleId, [1]))).toMatchObject({ total: 200, pay_out: 100 });
  expect(await one('SELECT remaining_amount AS r, status AS s FROM credit_bills')).toEqual({ r: 0, s: 'paid' });
  expect((await getShiftSummary(db, 1)).cash_refunds).toBe(100);
});

test('reverting a bill refunds it with charges, once, and only for admins', async () => {
  const id = await product();
  const saleId = await sell(await add([], id, 2), { orderType: 'dine_in' }); // 440
  await expect(revertBill(db, cashier, saleId, 'cash', 'x')).rejects.toThrow('admin');
  await expect(revertBill(db, admin, saleId, 'cash', ' ')).rejects.toThrow('reason');
  const slip = await getReturnSlip(db, await revertBill(db, admin, saleId, 'cash', 'Wrong bill'));
  expect(slip).toMatchObject({ total: 440, notes: 'FULL BILL REVERT. Wrong bill' });
  await expectStock(id, 10);
  await expect(revertBill(db, admin, saleId, 'cash', 'again')).rejects.toThrow('already');
  await expect(give(saleId, [1])).rejects.toThrow('0 can still');
  expect(await getShiftSummary(db, 1)).toMatchObject({ sales: 440, returns: 440, net_sales: 0, expected_cash: 1000 });
  const credit = await sell(await add([], id), { payment: { method: 'credit' }, customer: { name: 'A', phone: '' } });
  expect(await getReturnSlip(db, await revertBill(db, admin, credit, 'cash', 'x'))).toMatchObject({ pay_out: 0 });
  expect(await one('SELECT status AS s, remaining_amount AS r FROM credit_bills')).toEqual({ s: 'cancelled', r: 0 });
});

test('the drawer: start, cash in and out, sales by method, refunds, and the difference', async () => {
  const id = await product();
  const cash = await sell(await add([], id, 2)); // 400 cash
  const card = await sell(await add([], id), { payment: { method: 'card' } });
  await sell(await add([], id), { payment: { method: 'split_payment', amounts: { card: 50, cash: 200 } } }); // 150 cash stays
  await addTillEntry(db, admin, 'Cash In', 100, 'Coins');
  await addTillEntry(db, admin, 'Cash Out', 250, 'Milk');
  await expect(addTillEntry(db, admin, 'Cash Out', 99999, 'Too much')).rejects.toThrow('not that much');
  await expect(addTillEntry(db, admin, 'Cash In', 5, ' ')).rejects.toThrow('for');
  await give(cash, [1]);
  await give(card, [1], 'card'); // the drawer is not touched
  expect(await listTillEntries(db, 1)).toHaveLength(2);
  expect(await getShiftSummary(db, 1)).toMatchObject({
    bills: 3, cash: 550, card: 250, sales: 800, returns: 400, cash_refunds: 200, net_sales: 400, expected_cash: 1200, difference: null,
  });
  const shiftId = await closeShift(db, admin, 1190, 'ok');
  const summary = await getShiftSummary(db, shiftId);
  expect(summary).toMatchObject({ counted: 1190, difference: -10 });
  expect(shiftHtml(summary, settings)).toContain('Short');
  await expect(closeShift(db, admin, 0, '')).rejects.toThrow('Start your shift');
  await expect(give(cash, [1])).rejects.toThrow('Start your shift');
});

test('a refund belongs to the shift that pays it, and closed shifts stay as they were', async () => {
  const id = await product();
  const saleId = await sell(await add([], id));
  await closeShift(db, admin, 1200, '');
  const before = await getShiftSummary(db, 1);
  await startShift(db, admin, 500);
  await revertBill(db, admin, saleId, 'cash', 'x');
  expect(await getShiftSummary(db, 1)).toEqual(before);
  expect((await getShiftSummary(db, 2)).expected_cash).toBe(300);
});

test('history: cashiers see their own bills and shifts, and can open others by the exact number', async () => {
  const id = await product();
  const saleId = await sell(await add([], id, 2));
  await startShift(db, cashier, 0);
  await sell(await add([], id), {}, cashier);
  await give(saleId, [1], 'cash', cashier);
  const { day } = await one<{ day: string }>("SELECT date('now', 'localtime') AS day");
  const range = { from: day, to: day, search: '' };
  expect((await listSales(db, admin, range)).totals).toEqual({ count: 2, total: 600, refunded: 200 });
  const mine = await listSales(db, cashier, range);
  expect(mine.rows).toMatchObject([{ cashier: 'Kamal', total_amount: 200 }]);
  const { n } = await one<{ n: string }>(`SELECT invoice_number AS n FROM sales WHERE id = ${saleId}`);
  expect((await listSales(db, cashier, { from: '2020-01-01', to: '2020-01-01', search: n.toLowerCase() })).rows).toMatchObject([{ id: saleId, refunded: 200 }]);
  expect((await listSales(db, cashier, { ...range, search: n.slice(0, -1) })).rows).toHaveLength(1);
  expect(await listShifts(db, cashier)).toHaveLength(1);
  expect(await listShifts(db, admin)).toHaveLength(2);
  expect(returnHtml((await listReturnsOfSale(db, saleId))[0], settings)).toContain('Broken');
});
