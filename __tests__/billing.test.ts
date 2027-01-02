import type { Database } from '@/db/database';
import {
  addToCart, chargeFor, getPriceTiers, getSellable, getTotals, listSellable, lowerQuantity, setLineDiscount, type CartLine,
} from '@/services/cart';
import { listKots, sendKot } from '@/services/kot';
import { defaultPermissions, type Actor } from '@/services/permissions';
import { saveProduct, type ProductInput } from '@/services/products';
import { billHtml, kotHtml } from '@/services/receipt';
import { checkout, getBill, getProvisionalBill, type CheckoutInput } from '@/services/sales';
import { loadSettings, saveSettings, type Settings } from '@/services/settings';
import { getOpenShift, startShift } from '@/services/shifts';
import { listTables, loadTableLines, saveTableOrder } from '@/services/tableOrders';
import { saveTaxClass } from '@/services/taxClasses';
import { setUpShop } from '@/services/users';
import { createTestDb } from './testDb';

const admin: Actor = { id: 1, username: 'owner', role: 'admin', permissions: defaultPermissions('admin') };
const cashier: Actor = { id: 1, username: 'c', role: 'cashier', permissions: defaultPermissions('cashier') };

let db: Database;
let settings: Settings;
beforeEach(async () => {
  db = await createTestDb();
  await setUpShop(db, { shopName: 'Shop & Co', restaurant: true, currencySymbol: 'Rs.', currencyCode: 'LKR', username: 'owner', password: 'secret1' });
  await saveSettings(db, admin, {
    table_management_enabled: '1', restaurant_table_count: '3', service_charge_enabled: '1', service_charge_value: '10',
    delivery_charge_enabled: '1', delivery_charge_value: '150',
  });
  settings = await loadSettings(db);
  await startShift(db, admin, 1000);
});

const product = (over: Partial<ProductInput> = {}) => saveProduct(db, admin, {
  name: 'Rice', barcode: '', category_id: null, tax_class_id: null, hsn_sac_code: '', price: 200, cost: 150,
  wholesale_price: 0, stock: 10, min_stock_level: 0, description: '', discount_type: 'none', discount_value: 0,
  is_unlimited: false, unit: null, expire_date: '', image_path: null, variants: null, ...over,
});
const add = async (lines: CartLine[], id: number, quantity = 1, options = {}) =>
  addToCart(lines, (await getSellable(db, id))!, quantity, await getPriceTiers(db, id), options);
const sell = (lines: CartLine[], over: Partial<CheckoutInput> = {}, actor = admin) => checkout(db, actor, settings, {
  lines, orderType: 'takeaway', table: null, orderNumber: null, billDiscount: null, waiveCharge: false,
  customer: { name: '', phone: '' }, payment: { method: 'card' }, ...over,
});
const one = async <T>(sql: string) => (await db.get<T>(sql))!;
const stockOf = async (id: number) => (await one<{ n: number }>(`SELECT stock_quantity AS n FROM products WHERE id = ${id}`)).n;

test('a cash sale takes stock, records cost and batches, and numbers the bill', async () => {
  const id = await product();
  const lines = await add([], id, 3);
  const saleId = await sell(lines, { payment: { method: 'cash', received: 1000 } });
  expect(await stockOf(id)).toBe(7);
  expect(await one('SELECT total_amount, payment_received, balance, customer_name, shift_id FROM sales')).toEqual({
    total_amount: 600, payment_received: 1000, balance: -400, customer_name: 'Walk-in Customer', shift_id: 1,
  });
  expect(await one('SELECT unit_cost, subtotal FROM sale_items')).toEqual({ unit_cost: 150, subtotal: 600 });
  expect(await one('SELECT quantity FROM sale_item_batch_allocations')).toEqual({ quantity: 3 });
  expect(await one('SELECT quantity_remaining AS q FROM stock_batches')).toEqual({ q: 7 });
  expect(await one('SELECT quantity_change AS q, change_type AS t FROM stock_history')).toEqual({ q: -3, t: 'sale' });
  expect(await one('SELECT payment_method AS m, amount FROM sale_payments')).toEqual({ m: 'cash', amount: 600 });
  await sell(await add([], id));
  const first = (await getBill(db, saleId))!.invoice_number!;
  expect(first).toMatch(new RegExp(`^${settings.invoice_prefix}\\d{8}-0001$`));
  expect(await one('SELECT invoice_number AS n FROM sales ORDER BY id DESC')).toEqual({ n: first.replace('0001', '0002') });
});

test('stock limits, whole numbers and prices per batch', async () => {
  const id = await product({ stock: 2 });
  await db.run(`INSERT INTO stock_batches (product_id, quantity_received, quantity_remaining, unit_cost, unit_price, received_at)
    VALUES (?, 3, 3, 160, 220, '2026-01-01')`, [id]);
  await db.run('UPDATE products SET stock_quantity = 5 WHERE id = ?', [id]);
  let lines = await add([], id, 3);
  expect(lines.map((l) => [l.quantity, l.unit_price])).toEqual([[2, 200], [1, 220]]);
  lines = await add(lines, id, 2);
  expect(lines.map((l) => [l.quantity, l.unit_price])).toEqual([[2, 200], [3, 220]]);
  await expect(add(lines, id)).rejects.toThrow('Only 5');
  // More of a line stays at that line's price, and there is no more at 220
  await expect(add(lowerQuantity(lines, lines[0].key, 1), id, 1, { like: lines[1] })).rejects.toThrow('Only 0 more');
  lines = await add(lowerQuantity(lines, lines[0].key, 1), id, 1, { like: lines[0] });
  expect(lines.map((l) => [l.quantity, l.unit_price])).toEqual([[2, 200], [3, 220]]);
  await expect(add([], id, 1.5)).rejects.toThrow('whole');
  expect(await add([], await product({ name: 'Sugar', unit: 'KG', stock: 2 }), 1.25)).toMatchObject([{ quantity: 1.25, unit: 'KG' }]);
  const water = await product({ name: 'Water', is_unlimited: true, cost: 5, wholesale_price: 180 });
  await sell(await add([], water, 50, { wholesale: true }));
  expect(await one("SELECT unit_cost, unit_price FROM sale_items WHERE product_name = 'Water'")).toEqual({ unit_cost: 5, unit_price: 180 });
});

test('totals: item discount, tax, bill discount and the right charge', async () => {
  await saveTaxClass(db, admin, { name: 'VAT', rate: 18, split_mode: 'none', is_default: true });
  const id = await product({ discount_type: 'percentage', discount_value: 10 });
  const lines = await add([], id, 2); // 2 x 180 = 360, tax 64.80
  expect(getTotals(lines, settings)).toMatchObject({ subtotal: 360, tax: 64.8, discount: 40, total: 424.8 });
  const dineIn = getTotals(lines, settings, { type: 'pct', value: 10 }, chargeFor(settings, 'dine_in'));
  expect(dineIn).toMatchObject({ billDiscount: 42.48, charge: 42.48, total: 424.8 });
  expect(getTotals(lines, settings, null, chargeFor(settings, 'delivery')).total).toBe(574.8);
  expect(chargeFor(settings, 'takeaway')).toBeNull();
  expect(getTotals(lines, settings, { type: 'flat', value: 9999 }).total).toBe(0);
  const saleId = await sell(lines, { orderType: 'delivery', billDiscount: { type: 'flat', value: 20 } });
  const bill = (await getBill(db, saleId))!;
  expect(bill).toMatchObject({ subtotal: 400, discount: 60, total: 554.8, taxes: [{ name: 'VAT', amount: 64.8 }], charges: [{ label: 'delivery', amount: 150 }] });
  expect(bill.subtotal - bill.discount + 64.8 + 150).toBeCloseTo(bill.total, 6);
  expect(() => setLineDiscount(lines, lines[0].key, 'fixed', 500)).toThrow('price');
  expect(setLineDiscount(lines, lines[0].key, 'none', 0)[0].discount_amount).toBe(0);
});

test('payments: short cash, split change, credit and references', async () => {
  const id = await product();
  const lines = await add([], id); // 200
  await expect(sell(lines, { payment: { method: 'cash', received: 199 } })).rejects.toThrow('less');
  await expect(sell(lines, { payment: { method: 'cash', received: NaN } })).rejects.toThrow('less');
  await expect(sell(lines, { payment: { method: 'credit' } })).rejects.toThrow('customer');
  await expect(sell(lines, { payment: { method: 'bank_transfer', reference: ' ' } })).rejects.toThrow('reference');
  await expect(sell(lines, { payment: { method: 'split_payment', amounts: { card: 250 } } })).rejects.toThrow('Only cash');
  await expect(sell(lines, { payment: { method: 'split_payment', amounts: { card: 50, cash: 100 } } })).rejects.toThrow('cover');
  expect(await stockOf(id)).toBe(10);
  await sell(lines, { payment: { method: 'split_payment', amounts: { card: 50, cash: 200 } } });
  expect(await one('SELECT payment_received AS r, balance AS b FROM sales')).toEqual({ r: 250, b: 50 });
  expect(await db.all('SELECT payment_method AS m, amount AS a FROM sale_payments ORDER BY m')).toEqual([{ m: 'card', a: 50 }, { m: 'cash', a: 150 }]);
  await sell(lines, { payment: { method: 'credit' }, customer: { name: 'Nimal', phone: '077' } });
  await sell(lines, { payment: { method: 'credit' }, customer: { name: 'nimal', phone: '077' } });
  expect(await one('SELECT COUNT(*) AS n FROM customers')).toEqual({ n: 1 });
  expect(await one('SELECT remaining_amount AS r, status AS s, customer_id AS c FROM credit_bills')).toEqual({ r: 200, s: 'pending', c: 1 });
});

test('a failed sale changes nothing', async () => {
  const rice = await product();
  const tea = await product({ name: 'Tea', stock: 1 });
  const lines = await add(await add([], rice, 2), tea);
  await sell(await add([], tea));
  await expect(sell(lines)).rejects.toThrow('Tea');
  expect(await stockOf(rice)).toBe(10);
  expect(await one('SELECT COUNT(*) AS n FROM sales')).toEqual({ n: 1 });
  await expect(sell(await add([], rice), { billDiscount: { type: 'pct', value: 5 } }, cashier)).rejects.toThrow('not allowed');
});

test('a table order: saved, sent to the kitchen in rounds, billed, freed', async () => {
  const rice = await product();
  const table = { id: (await listTables(db))[0].id, number: 1 };
  expect(await listTables(db)).toHaveLength(3);
  await saveTableOrder(db, admin, table.id, await add([], rice, 2));
  expect((await listTables(db))[0]).toMatchObject({ items: 1, amount: 400 });

  const first = await sendKot(db, admin, await loadTableLines(db, table.id), table);
  expect(first.tickets[0]).toMatchObject({ order_number: 1, kot_number: 1, table_number: 1, items: [{ quantity: 2 }] });
  await expect(sendKot(db, admin, first.lines, table)).rejects.toThrow('already');
  const second = await sendKot(db, admin, await add(first.lines, rice), table);
  expect(second.tickets[0]).toMatchObject({ order_number: 2, items: [{ quantity: 1 }] });
  expect(await loadTableLines(db, table.id)).toMatchObject([{ quantity: 3, kot_sent_qty: 3 }]);

  const lines = await loadTableLines(db, table.id);
  await expect(sell(lines, { orderType: 'dine_in' })).rejects.toThrow('table');
  const saleId = await sell(lines, { orderType: 'dine_in', table, orderNumber: 2 });
  expect(await getBill(db, saleId)).toMatchObject({ table_number: 1, order_number: null, total: 660 });
  expect((await listTables(db))[0].order_id).toBeNull();
  await expect(sell(lines, { orderType: 'dine_in', table })).rejects.toThrow('already billed');
});

test('restaurant features can only be turned off when no table has an order; then it sells as a shop', async () => {
  const rice = await product();
  const [{ id }] = await listTables(db);
  await saveTableOrder(db, admin, id, await add([], rice));
  await expect(saveSettings(db, admin, { restaurant_mode: '0' })).rejects.toThrow('open order');
  await expect(saveSettings(db, admin, { table_management_enabled: '0' })).rejects.toThrow('open order');
  await saveTableOrder(db, admin, id, []);
  await saveSettings(db, admin, { restaurant_mode: '0' });
  settings = await loadSettings(db);
  expect(chargeFor(settings, 'dine_in')).toBeNull();
  await sell(await add([], rice), { orderType: null });
  expect(await one('SELECT total_amount AS t, table_id, service_charge_amount AS s FROM sales')).toEqual({ t: 200, table_id: null, s: 0 });
});

test('removing every item frees the table; takeaway tickets have no table', async () => {
  const rice = await product();
  const [{ id }] = await listTables(db);
  await saveTableOrder(db, admin, id, await add([], rice));
  await saveTableOrder(db, admin, id, []);
  expect((await listTables(db))[0].order_id).toBeNull();
  expect(await one(`SELECT status FROM restaurant_tables WHERE id = ${id}`)).toEqual({ status: 'free' });
  await sendKot(db, admin, await add([], rice), null);
  expect(await listKots(db, { userId: 1 })).toMatchObject([{ table_number: null }]);
});

test('nothing is sold without a shift, and only one can be open', async () => {
  await expect(startShift(db, admin, 0)).rejects.toThrow('already open');
  await db.run("UPDATE shifts SET status = 'closed'");
  expect(await getOpenShift(db, 1)).toBeNull();
  await expect(sell(await add([], await product()))).rejects.toThrow('shift');
});

test('printed bills and tickets are escaped and complete', async () => {
  const id = await product({ name: '<b>Rice</b>' });
  const lines = await add([], id, 2);
  const bill = billHtml((await getBill(db, await sell(lines)))!, settings, { copy: true });
  for (const text of ['Shop &#38; Co', '&#60;b&#62;Rice', 'Rs. 400.00', 'DUPLICATE / REPRINT']) expect(bill).toContain(text);
  expect(bill).not.toContain('<b>Rice');
  const provisional = await getProvisionalBill(db, admin, settings, {
    lines, orderType: 'dine_in', table: { id: 1, number: 7 }, orderNumber: null, billDiscount: null, waiveCharge: false, customer: { name: '', phone: '' },
  });
  expect(provisional.total).toBe(440);
  expect(billHtml(provisional, { ...settings, bill_language: 'si' })).toContain('මුළු එකතුව');
  const { tickets: [ticket] } = await sendKot(db, admin, lines.map((l) => ({ ...l, is_parcel: true })), null);
  expect(kotHtml(ticket, settings)).toContain('ORDER #01');
  // Only a table's ticket has a part to pack; a takeaway order is packed anyway
  expect(kotHtml(ticket, settings)).not.toContain('PACK');
  expect(kotHtml({ ...ticket, items: ticket.items.map((i) => ({ ...i, is_parcel: true })) }, settings)).toContain('PACK');
  expect(await listSellable(db, { search: 'rice' })).toHaveLength(1);
});
