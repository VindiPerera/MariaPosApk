import { JSDOM } from 'jsdom';
import type { Database } from '@/db/database';
import { addToCart, chargeFor, getPriceTiers, getSellable, listSellable, NO_EXTRAS, type CartLine, type OrderType } from '@/services/cart';
import { saveCategory } from '@/services/categories';
import { getCredit, listCreditBills, saveCustomer, takeCreditPayment } from '@/services/customers';
import { countHeld, holdOrder, listHeld, takeHeld, type HeldCart } from '@/services/heldOrders';
import { listKots, readSections, sendKot, unsentQuantity, type KotTicket } from '@/services/kot';
import { defaultPermissions, type Actor } from '@/services/permissions';
import { printerFor } from '@/services/printing';
import { getProduct, saveProduct, type ProductInput } from '@/services/products';
import { kotHtml } from '@/services/receipt';
import { checkout, getBill, type CheckoutInput } from '@/services/sales';
import { loadSettings, saveSettings, type Settings } from '@/services/settings';
import { startShift } from '@/services/shifts';
import { countWaitingSms, sendCreditReminder, sendPaymentSms, sendTestSms, sendWaitingSms } from '@/services/sms';
import { BILL_SMS, fillIn, mobileNumber } from '@/services/smsMessages';
import { getStoreReport, listStore, transferToShop } from '@/services/store';
import { getDelivery, receiveStock, saveSupplier } from '@/services/suppliers';
import { buildRounds } from '@/services/sync/push';
import { listTables, loadTableLines } from '@/services/tableOrders';
import { localNow } from '@/services/time';
import { setUpShop } from '@/services/users';
import { WAITER_PAGE } from '@/services/waiterPage';
import { createWaiterServer } from '@/services/waiterServer';
import { readXlsx, writeXlsx } from '@/services/xlsx';
import { createTestDb } from './testDb';

const admin: Actor = { id: 1, username: 'owner', role: 'admin', permissions: defaultPermissions('admin') };
const cashier: Actor = { ...admin, role: 'cashier', permissions: { ...defaultPermissions('cashier'), can_apply_bill_discount: false } };
const today = localNow().slice(0, 10);
let db: Database;
let settings: Settings;
beforeEach(async () => {
  db = await createTestDb();
  await setUpShop(db, { shopName: 'Bakery', restaurant: true, currencySymbol: 'Rs.', currencyCode: 'LKR', username: 'owner', password: 'secret1' });
  await saveSettings(db, admin, { table_management_enabled: '1', restaurant_table_count: '3', service_charge_enabled: '1', service_charge_type: 'pct', service_charge_value: '10' });
  await startShift(db, admin, 0);
  settings = await loadSettings(db);
});
const product = (name: string, over: Partial<ProductInput> = {}) => saveProduct(db, admin, {
  name, barcode: '', category_id: null, tax_class_id: null, hsn_sac_code: '', price: 100, cost: 60, wholesale_price: 0, stock: 50, min_stock_level: 0,
  description: '', discount_type: 'none', discount_value: 0, is_unlimited: false, unit: null, expire_date: '', image_path: null, variants: null, ...over,
});
const add = async (lines: CartLine[], id: number, quantity = 1, options = {}) => addToCart(lines, (await getSellable(db, id))!, quantity, await getPriceTiers(db, id), options);
const order = (lines: CartLine[], over: Partial<CheckoutInput> = {}): CheckoutInput => ({
  lines, orderType: 'takeaway', table: null, orderNumber: null, billDiscount: null, waiveCharge: false, customer: { name: '', phone: '' }, payment: { method: 'cash', received: 1e5 }, ...over,
});
const category = async (name: string) => { await saveCategory(db, admin, name); return (await db.get<{ id: number }>('SELECT id FROM categories WHERE name = ?', [name]))!.id; };

test('a held bill comes back once, exactly as it was', async () => {
  const cart: HeldCart = {
    lines: (await add([], await product('Bun'), 3)).map((l) => ({ ...l, kot_sent_qty: 2 })), orderType: 'delivery', orderNumber: 7, wholesale: true, billDiscount: { type: 'pct', value: 5 }, waiveCharge: false,
    customCharge: { type: 'flat', value: 50 }, extras: { ...NO_EXTRAS, table: 20 }, customer: { name: 'Nimal', phone: '0771234567' }, approvedBy: admin,
  };
  await expect(holdOrder(db, admin, { ...cart, lines: [] }, 0)).rejects.toThrow('empty');
  await holdOrder(db, admin, cart, 355);
  expect(await listHeld(db)).toMatchObject([{ items: 1, total: 355, by: 'Owner', cart: { customer: { name: 'Nimal' } } }]);
  const back = await takeHeld(db, 1);
  expect({ ...back, lines: back.lines.map((l) => ({ ...l, key: 0 })) }).toEqual({ ...cart, lines: cart.lines.map((l) => ({ ...l, key: 0 })) });
  expect(back.lines[0].key).not.toBe(cart.lines[0].key);
  await expect(takeHeld(db, 1)).rejects.toThrow('no longer on hold');
  expect(await countHeld(db)).toBe(0);
});

test('a retail sale has no charge, and a charge can be changed on one bill', async () => {
  const lines = await add([], await product('Bun'), 10);
  expect(chargeFor(settings, 'retail', { customCharge: { type: 'flat', value: 5 } })).toBeNull();
  expect(chargeFor(settings, 'dine_in', { waiveCharge: true, customCharge: { type: 'flat', value: 5 } })).toBeNull();
  // Also when Settings has none for deliveries
  expect(chargeFor(settings, 'delivery', { customCharge: { type: 'flat', value: 5 } })).toEqual({ kind: 'delivery', type: 'flat', value: 5 });
  const total = async (over: Partial<CheckoutInput>, by = admin) => (await getBill(db, await checkout(db, by, settings, order(lines, over))))!;
  expect((await total({ orderType: 'retail' })).total).toBe(1000);
  const delivery = await total({ orderType: 'delivery', customCharge: { type: 'pct', value: 15 } });
  expect([delivery.total, delivery.charges]).toEqual([1150, [{ label: 'delivery', amount: 150 }]]);
  await expect(total({ orderType: 'delivery', customCharge: { type: 'pct', value: 1 } }, cashier)).rejects.toThrow('not allowed');
  await expect(total({ orderType: 'delivery', customCharge: { type: 'pct', value: 101 } })).rejects.toThrow('valid charge');
  expect((await total({ orderType: 'delivery', customCharge: { type: 'pct', value: 1 }, approvedBy: admin }, cashier)).total).toBe(1010);
});

test('wholesale prices also work in a restaurant', async () => {
  const id = await product('Bun', { wholesale_price: 80 });
  expect((await add([], id, 2, { wholesale: true }))[0].unit_price).toBe(80);
  expect((await add([], await product('Tea'), 2, { wholesale: true }))[0].unit_price).toBe(100);
});

test('products that are not for the kitchen stay off the ticket, also after loading a table', async () => {
  const water = await product('Water', { kot: false });
  const bun = await product('Bun');
  expect([(await getProduct(db, water))!.kot, (await getProduct(db, bun))!.kot]).toEqual([false, true]);
  const lines = await add(await add([], water, 2), bun);
  const [table] = await listTables(db);
  const sent = await sendKot(db, admin, lines, { id: table.id, number: table.table_number });
  expect(sent.tickets.map((t) => t.items.map((i) => i.product_name))).toEqual([['Bun']]);
  const loaded = await loadTableLines(db, table.id);
  expect(loaded.map(unsentQuantity)).toEqual([0, 0]);
  expect(loaded[0].no_kot).toBe(true);
  await expect(sendKot(db, admin, await add([], water), null)).rejects.toThrow('already has everything');
  // An edit that says nothing about it changes nothing
  const { kot, ...input } = (await getProduct(db, water))!;
  expect(kot).toBe(false);
  await saveProduct(db, admin, input, water);
  expect((await getProduct(db, water))!.kot).toBe(false);
});

describe('separate tickets', () => {
  let lines: CartLine[];
  beforeEach(async () => {
    const [pastry, drinks, food] = [await category('Pastry'), await category('Cold drinks'), await category('Food')];
    lines = [];
    for (const [name, category_id] of [['Rice', food], ['Cake', pastry], ['Cola', drinks], ['Loose', null]] as const) lines = await add(lines, await product(name, { category_id }));
    await saveSettings(db, admin, { kot_category_sections: JSON.stringify({ [pastry]: 'BUNS', [food]: 'KITCHEN' }) });
  });
  test('Buns, Beverages and Kitchen share one order number, and each has its own ticket', async () => {
    const { tickets, lines: sent } = await sendKot(db, admin, lines, null, { orderType: 'delivery' });
    // A category without a choice goes by its name
    expect(tickets.map((t) => [t.section, t.order_number, t.kot_number, t.items.map((i) => i.product_name)])).toEqual([
      ['BUNS', 1, 1, ['Cake']], ['BEVERAGES', 1, 2, ['Cola']], ['KITCHEN', 1, 3, ['Rice', 'Loose']],
    ]);
    expect(sent.every((l) => unsentQuantity(l) === 0)).toBe(true);
    const print = (t: KotTicket) => kotHtml(t, settings);
    expect(print(tickets[0])).toContain('BUNS - KOT');
    expect(print(tickets[1])).toContain('BEVERAGES - KOT');
    expect(print(tickets[2])).toContain('KITCHEN ORDER TICKET');
    expect(print(tickets[2])).toContain('DELIVERY');
  });
  test('one ticket until a category is given to Buns or Beverages', async () => {
    for (const saved of ['{}', '{"1":"KITCHEN"}', 'broken', '{"1":"BAR"}', 'null']) {
      await db.run("INSERT OR REPLACE INTO app_settings (key, value) VALUES ('kot_category_sections', ?)", [saved]);
      expect((await sendKot(db, admin, lines, null)).tickets.map((t) => [t.section, t.items.length])).toEqual([['', 4]]);
    }
    expect(readSections('{"1":"BAR","2":"BUNS"}')).toEqual({ 2: 'BUNS' });
  });
  test('each section uses its own printer, or the kitchen printer, or the bill printer', () => {
    const on = { ...settings, kot_print_separately: '1', printer_address: 'bill', kitchen_printer_address: 'kitchen', kot_buns_printer_address: 'buns' };
    expect([printerFor(on, 'BUNS'), printerFor(on, 'BEVERAGES'), printerFor(on, 'KITCHEN'), printerFor(on, true), printerFor(on)]).toEqual(['buns', 'kitchen', 'kitchen', 'kitchen', 'bill']);
    expect(printerFor({ ...on, kot_print_separately: '0' }, 'BUNS')).toBe('bill');
    expect(printerFor({ ...on, kitchen_printer_address: '' }, 'BEVERAGES')).toBe('bill');
  });
  test('old tickets are found by number, table, cashier and day', async () => {
    const [, second] = await listTables(db);
    await sendKot(db, admin, lines, { id: second.id, number: second.table_number });
    await db.run("UPDATE kot_tickets SET printed_at = '2026-01-05T06:00:00' WHERE section = 'BUNS'");
    const find = async (filter: Parameters<typeof listKots>[1]) => (await listKots(db, filter)).map((t) => t.section);
    expect(await find({ search: '#1' })).toHaveLength(3);
    expect(await find({ search: '2' })).toHaveLength(3); // table 2
    expect(await find({ search: '3' })).toEqual([]);
    expect(await find({ search: 'OWN' })).toHaveLength(3);
    expect(await find({ search: '%' })).toEqual([]);
    expect(await find({ from: '2026-01-05', to: '2026-01-05' })).toEqual(['BUNS']);
    expect(await find({ from: today, to: today })).toEqual(['KITCHEN', 'BEVERAGES']);
  });
});

test('goods received into the Store are not for sale, not in the cloud, and still owed to the supplier', async () => {
  const bun = await product('Bun', { stock: 5 });
  const supplierId = await saveSupplier(db, admin, { name: 'Mill', contact_person: '', phone: '', email: '', address: '', notes: '' });
  const receive = (location: 'shop' | 'warehouse', quantity: number, unitCost: number) => receiveStock(db, admin, {
    supplierId, location, receivedOn: today, reference: '', notes: '', lines: [{ productId: bun, name: 'Bun', quantity, unitCost, unitPrice: 130, lot: 'L1', expiry: '2030-01-01' }],
    payment: { amount: 0, method: 'cash', chequeDate: '', notes: '', fromDrawer: false },
  });
  const batch = await receive('warehouse', 10, 50);
  await receive('warehouse', 10, 70);
  expect(await listStore(db)).toMatchObject([{ id: bun, quantity: 20, cost: 60, shop: 5 }]);
  expect(await getSellable(db, bun)).toMatchObject({ stock: 5, price: 100 });
  expect((await getDelivery(db, batch)).delivery).toMatchObject({ location: 'warehouse', owed: 500 });
  expect(JSON.stringify(await getStoreReport(db, today, today))).toContain('Lot L1, Expires 2030-01-01');
  const cloud = async () => {
    const all = Object.assign({}, ...(await buildRounds(db, '1970-01-01T00:00:00'))) as Record<string, Record<string, unknown>[]>;
    return { deliveries: all.grr_sessions?.length ?? 0, start: all.products[0].stock_quantity, moves: (all.stock_history ?? []).map((h) => h.quantity_change) };
  };
  expect(await cloud()).toEqual({ deliveries: 0, start: 5, moves: [] });
  await transferToShop(db, admin, [{ id: bun, quantity: 4 }], '');
  expect(await cloud()).toEqual({ deliveries: 0, start: 5, moves: [4] });
  expect((await getDelivery(db, await receive('shop', 3, 50))).delivery.location).toBe('shop');
  expect(await getSellable(db, bun)).toMatchObject({ stock: 12, price: 130 });
  expect(await cloud()).toMatchObject({ deliveries: 1, start: 5 });
});

test('billing can show only what is low or finished', async () => {
  for (const [name, stock] of [['Full', 6], ['Low', 5], ['Out', 0]] as const) await product(name, { stock });
  await product('Water', { is_unlimited: true, stock: 0 });
  const variant = { barcode: '', price: 100, cost: 60, wholesale_price: 0, min_stock_level: 0, is_active: true };
  await product('Shirt', { variants: [{ ...variant, path: [['Size', 'S']], stock: 2 }, { ...variant, path: [['Size', 'M']], stock: 20 }] });
  const names = async (stock: 'all' | 'low' | 'out') => (await listSellable(db, { stock })).map((p) => p.name);
  expect(await names('low')).toEqual(['Low', 'Shirt']);
  expect(await names('out')).toEqual(['Out']);
  expect(await names('all')).toHaveLength(5);
});

describe('SMS', () => {
  let sent: { url: string; fields: Record<string, string> }[];
  let answer: () => Response;
  const own = { sms_api_user_id: '42', sms_api_key: 'k&y', sms_sender_id: 'Bakery' };
  const nimal = { name: 'Nimal', phone: '0771234567' };
  beforeEach(async () => {
    sent = [];
    answer = () => Response.json({ success: true });
    globalThis.fetch = (async (url: string, init: RequestInit) => {
      const response = answer();
      sent.push({ url, fields: Object.fromEntries(new URLSearchParams(String(init.body))) });
      return response;
    }) as typeof fetch;
    await saveSettings(db, admin, own);
    settings = await loadSettings(db);
  });
  const sell = async (over: Partial<CheckoutInput> = {}) => checkout(db, admin, settings, order(await add([], await product('Bun'), 2), { customer: nimal, ...over }));
  const pushed = async () => (await buildRounds(db, '1970-01-01T00:00:00')).flatMap((r) => (r.sales ?? []) as { customer_phone: string | null }[]).map((s) => s.customer_phone);

  test('the bill goes out once with the own account, and the cloud does not send it as well', async () => {
    const bill = (await getBill(db, await sell()))!;
    expect(await countWaitingSms(db)).toBe(1);
    expect(await pushed()).toEqual([null, '0771234567']); // the number only follows when the cloud knows the sale
    await Promise.all([sendWaitingSms(db), sendWaitingSms(db)]);
    await sendWaitingSms(db);
    expect(sent).toHaveLength(1);
    expect(sent[0].url).toBe('https://smslenz.lk/api/send-sms');
    expect(sent[0].fields).toMatchObject({ user_id: '42', api_key: 'k&y', sender_id: 'Bakery', contact: '+94771234567' });
    for (const part of ['Your eBill from Bakery', `Invoice: ${bill.invoice_number}`, 'Customer: Nimal', 'Bun x2 = 200.00', 'Total: Rs.200.00', 'Payment: Cash', 'Paid: Rs.100,000.00', 'Balance: Rs.99,800.00']) {
      expect(sent[0].fields.message).toContain(part);
    }
    // Also when the account is removed before the next sync
    await saveSettings(db, admin, { sms_api_key: '' });
    expect(await pushed()).toEqual([null, '0771234567']);
  });

  test('without an own account the cloud sends the bill, unless the shop wants none', async () => {
    await saveSettings(db, admin, { sms_api_key: '' });
    settings = await loadSettings(db);
    await sell();
    expect(await countWaitingSms(db)).toBe(0);
    expect(await pushed()).toEqual(['0771234567']);
    await saveSettings(db, admin, { sms_bill_enabled: '0' });
    expect(await pushed()).toEqual([null, '0771234567']);
  });

  test('tries again after a problem, for three days, and a refused message does not stop the others', async () => {
    answer = () => { throw new Error('offline'); };
    await sell();
    await expect(sendWaitingSms(db)).rejects.toThrow('Cannot reach');
    expect(await countWaitingSms(db)).toBe(1);
    answer = () => Response.json({ success: false });
    await sell();
    await sendWaitingSms(db);
    expect([sent.length, await countWaitingSms(db)]).toEqual([2, 2]);
    answer = () => Response.json({ success: true });
    await db.run("UPDATE sms_pending SET created_at = datetime('now', 'localtime', '-4 days') WHERE id = 1");
    await sendWaitingSms(db);
    expect([sent.length, await countWaitingSms(db)]).toEqual([3, 0]);
  });

  test('a wrong number, a walk-in customer and a shop that wants no bill SMS send nothing', async () => {
    await sell({ customer: { name: 'Kamal', phone: '12' } });
    await sendWaitingSms(db);
    await sell({ customer: { name: '', phone: '' } });
    settings = { ...settings, sms_bill_enabled: '0' };
    await sell();
    expect([sent.length, await countWaitingSms(db)]).toEqual([0, 0]);
  });

  test('a payment text has the numbers of the paid bills, and waits when there is no internet', async () => {
    const id = await saveCustomer(db, admin, { ...nimal, email: '', address: '', notes: '' });
    await saveSettings(db, admin, { sms_bill_enabled: '0', sms_tpl_credit_payment: '{customer_name}|{amount}|{total}|{paid}|{balance}|{payment_method}|{what}' });
    settings = await loadSettings(db);
    await sell({ payment: { method: 'credit' } });
    await sell({ payment: { method: 'credit' } });
    const before = (await getCredit(db, id)).bills;
    await takeCreditPayment(db, admin, id, { amount: 250, method: 'cash', notes: '' });
    expect(await sendPaymentSms(db, id, { before, method: 'Cash' }, settings)).toBe('sent');
    expect(sent[0].fields.message).toBe('Nimal|250.00|400.00|250.00|150.00|Cash|{what}');
    answer = () => { throw new Error('offline'); };
    expect(await sendPaymentSms(db, id, { before, method: 'Cash' }, settings)).toBe('waiting');
    answer = () => Response.json({ success: true });
    await sendWaitingSms(db);
    expect([sent.length, await countWaitingSms(db)]).toEqual([2, 0]);
    await sendCreditReminder(db, admin, id, settings);
    await expect(sendCreditReminder(db, admin, id, settings)).rejects.toThrow('already reminded');
    await expect(sendTestSms(db, cashier, settings, nimal.phone)).rejects.toThrow('admin');
  });

  test('numbers and messages', () => {
    for (const typed of ['0771234567', '771234567', '94771234567', '+94 77 123 4567', '0094771234567']) expect(mobileNumber(typed)).toBe('+94771234567');
    for (const typed of ['', '0112345678', '07712345', '+44 7712 345678']) expect(mobileNumber(typed)).toBeNull();
    expect(fillIn('{a} {b} {toString} {', { a: '{b}', b: '$&' })).toBe('{b} $& {toString} {');
    expect(BILL_SMS).toContain('{items}');
  });
});

test('credit bills are found by status, day and sales limit', async () => {
  const id = await saveCustomer(db, admin, { name: 'Nimal', phone: '0771234567', email: '', address: '', notes: '' });
  const bun = await product('Bun');
  for (const quantity of [1, 2, 3]) await checkout(db, admin, settings, order(await add([], bun, quantity), { customer: { name: 'Nimal', phone: '0771234567' }, payment: { method: 'credit' } }));
  await takeCreditPayment(db, admin, id, { amount: 150, method: 'cash', notes: '' });
  const find = async (over = {}, limit?: Parameters<typeof listCreditBills>[3]) => {
    const { rows, totals } = await listCreditBills(db, { search: '', status: 'all', from: today, to: today, ...over }, 100, limit);
    return [rows.map((r) => r.status), totals.count, totals.owed];
  };
  expect(await find()).toEqual([['pending', 'partial', 'paid'], 3, 450]);
  expect(await find({ status: 'paid' })).toEqual([['paid'], 1, 0]);
  expect(await find({ status: 'pending', search: 'nim' })).toEqual([['pending'], 1, 300]);
  expect(await find({ from: '2020-01-01', to: '2020-01-02' })).toEqual([[], 0, 0]);
  expect(await find({}, { mode: 'max', limit: 200 })).toEqual([['partial', 'paid'], 2, 150]);
});

test('an Excel file keeps numbers as numbers and text as text', () => {
  const bytes = writeXlsx('Sales <1>', [{
    title: 'Items & more', note: 'Note', columns: [{ label: 'Name', kind: 'text' }, { label: 'Quantity', kind: 'number' }, { label: 'Amount', kind: 'money' }],
    rows: [['=1+1', 2.5, 1234.5], ['සිංහල "x"\u0001', null, -3]], total: ['Total', 2.5, 1231.5],
  }]);
  const rows = readXlsx(bytes).rows.map((r) => r.cells.map((c) => c && [c.text, c.isNumber]));
  expect(rows).toEqual([
    [['Sales <1>', false]], [['Items & more', false]], [['Note', false]], [['Name', false], ['Quantity', false], ['Amount', false]],
    [['=1+1', false], ['2.5', true], ['1234.5', true]], [['සිංහල "x"', false], undefined, ['-3', true]], [['Total', false], ['2.5', true], ['1231.5', true]],
  ]);
});

describe('waiters', () => {
  let server: ReturnType<typeof createWaiterServer>;
  let tickets: KotTicket[];
  beforeEach(async () => {
    await saveSettings(db, admin, { waiter_api_enabled: '1', waiter_api_pin: '123456' });
    tickets = [];
    server = createWaiterServer(db, { changeTable: async (_id, work) => { await work(); }, onOrder: (t) => { tickets.push(...t); } });
  });
  const ask = (method: string, path: string, authorization = '', body = '') => server({ method, path, authorization, body, from: 'x' });

  test('the page opens without a PIN and shows nothing of the shop, and the icon is no wrong PIN', async () => {
    await product('Secret cake');
    const page = await ask('GET', '/');
    expect(page).toMatchObject({ status: 200, html: WAITER_PAGE });
    for (let i = 0; i < 15; i += 1) expect((await ask('GET', '/favicon.ico')).status).toBe(404);
    expect((await ask('GET', '/api/tables', 'Bearer 123456')).status).toBe(200);
    expect((await ask('GET', '/api/menu')).status).toBe(401);
  });

  test('an order without anything for the kitchen is kept on the table', async () => {
    const water = await product('Water', { kot: false });
    const [table] = await listTables(db);
    const answer = await ask('POST', `/api/tables/${table.id}/order`, 'Bearer 123456', JSON.stringify({ items: [{ productId: String(water), quantity: 2, note: '' }] }));
    expect(answer).toMatchObject({ status: 200, body: { order: { orderNumber: 1, kotNumber: null } } });
    expect((await loadTableLines(db, table.id)).map((l) => l.quantity)).toEqual([2]);
    expect(tickets).toEqual([]);
  });

  test('a waiter orders in the browser', async () => {
    await product('<img src=x onerror=alert(1)>');
    await product('Fish', { unit: 'KG', price: 1000 });
    let sendFails = true;
    const dom = new JSDOM(WAITER_PAGE, { url: 'http://192.168.1.5:8765/', runScripts: 'dangerously', beforeParse(window) {
      const w = window as unknown as Record<string, unknown>;
      w.fetch = async (path: string, init: { method: string; headers: Record<string, string>; body?: string }) => {
        const { status, body } = await ask(init.method, path, init.headers.Authorization, init.body);
        // The order arrives, but its answer is lost
        if (init.method === 'POST' && sendFails) { sendFails = false; throw new Error('lost'); }
        return { ok: status === 200, status, json: async () => JSON.parse(JSON.stringify(body)) };
      };
      w.scrollTo = () => undefined;
      w.prompt = (text: string) => (text.startsWith('Fish') ? '0,5' : 'no sugar');
      Object.defineProperty(window, 'crypto', { value: globalThis.crypto });
    } });
    const { document } = dom.window;
    const wait = () => new Promise((done) => { setTimeout(done, 60); });
    const press = async (text: string) => {
      const button = [...document.querySelectorAll('button')].find((b) => (b.textContent === text || b.getAttribute('aria-label') === text || (b as unknown as { ariaLabel?: string }).ariaLabel === text) && !b.hidden);
      if (!button) throw new Error(`No button ${text}: ${document.body.textContent}`);
      button.click();
      await wait();
    };
    const pin = async (value: string) => { (document.getElementById('pin') as HTMLInputElement).value = value; await press('Connect'); };
    await pin('000000');
    expect(document.getElementById('error')!.textContent).toBe('Wrong PIN.');
    await pin('123456');
    await press('1Free');
    expect(document.querySelector('img')).toBeNull();
    await press('Add <img src=x onerror=alert(1)>');
    await press('Add Fish');
    await press('More');
    await press('Note');
    await press('Send to the main POS');
    expect(document.getElementById('error')!.textContent).toContain('Cannot reach');
    await press('Send to the main POS');
    expect(document.getElementById('title')!.textContent).toBe('Tables');
    expect(tickets).toHaveLength(1);
    expect(tickets[0].items.map((i) => [i.product_name, i.quantity])).toEqual([['<img src=x onerror=alert(1)> (Note: no sugar)', 2], ['Fish', 0.5]]);
    expect(document.body.textContent).toContain('2 item(s), 700.00');
    await press('Sign out');
    expect(dom.window.localStorage.getItem('pin')).toBeNull();
    dom.window.close();
  });
});

test('every kind of order can be held', async () => {
  const lines = await add([], await product('Bun'));
  for (const orderType of ['dine_in', 'takeaway', 'delivery', 'retail'] as OrderType[]) {
    await holdOrder(db, admin, { lines, orderType, orderNumber: null, wholesale: false, billDiscount: null, waiveCharge: false, customCharge: null, extras: NO_EXTRAS, customer: { name: '', phone: '' }, approvedBy: null }, 100);
  }
  expect((await listHeld(db)).map((h) => h.cart.orderType)).toEqual(['retail', 'delivery', 'takeaway', 'dine_in']);
});
