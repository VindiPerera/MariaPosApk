import type { Database } from '@/db/database';
import { getAlerts } from '@/services/alerts';
import { getAuditLog } from '@/services/audit';
import { getAccount, getPassbook, saveAccount } from '@/services/bank';
import { addToCart, findByBarcode, getPriceTiers, getSellable, listSellable, type Extras } from '@/services/cart';
import { getChequeTotals, listCheques, refreshCheques } from '@/services/cheques';
import { getCustomer, listCustomerBills } from '@/services/customers';
import { canOpen, defaultPermissions, type Actor } from '@/services/permissions';
import { deleteProduct, listProducts, saveProduct, type ProductInput } from '@/services/products';
import { billHtml, reportHtml } from '@/services/receipt';
import { canSeeReport, getReport, reportCsv, REPORTS, type ReportKey } from '@/services/reports';
import { getRefund, getReturnable, returnItems, revertBill } from '@/services/returns';
import { checkout, getBill, getProvisionalBill, listSales, type Payment } from '@/services/sales';
import { PARTIAL_NOTE, type SalesLimit } from '@/services/salesLimit';
import { loadSettings, saveSettings, type Settings } from '@/services/settings';
import { closeShift, getShiftSummary, listShifts, startShift } from '@/services/shifts';
import {
  addToStore, countStore, getStoreReport, listNotInStore, listStore, listTransferItems, listTransfers, receiveIntoStore, removeFromStore, saveStoreProduct, transferToShop,
} from '@/services/store';
import { buildRounds } from '@/services/sync/push';
import { localNow } from '@/services/time';
import { addAdmin2, deleteUser, login, saveUser, setUserActive, setUpShop, type UserInput } from '@/services/users';
import { createTestDb } from './testDb';

const admin: Actor = { id: 1, username: 'owner', role: 'admin', permissions: defaultPermissions('admin') };
const today = localNow().slice(0, 10);
const period = { from: today, to: today };
let db: Database;
let settings: Settings;
beforeEach(async () => {
  db = await createTestDb();
  await setUpShop(db, { shopName: 'Bakery', restaurant: false, currencySymbol: 'Rs.', currencyCode: 'LKR', username: 'owner', password: 'secret1' });
  settings = await loadSettings(db);
  await startShift(db, admin, 1000);
});
const product = (over: Partial<ProductInput> = {}) => saveProduct(db, admin, {
  name: 'Bun', barcode: '', category_id: null, tax_class_id: null, hsn_sac_code: '', price: 100, cost: 60, wholesale_price: 0, stock: 500,
  min_stock_level: 0, description: '', discount_type: 'none', discount_value: 0, is_unlimited: false, unit: null, expire_date: '', image_path: null, variants: null, ...over,
});
const sell = async (id: number, quantity: number, { payment = { method: 'card' }, extras, name = '', actor = admin }: { payment?: Payment; extras?: Extras; name?: string; actor?: Actor } = {}) =>
  checkout(db, actor, settings, {
    lines: addToCart([], (await getSellable(db, id))!, quantity, await getPriceTiers(db, id)), orderType: null, table: null, orderNumber: null, billDiscount: null,
    waiveCharge: false, customer: { name, phone: '' }, payment, extras,
  });
const newUser = (over: Partial<UserInput> = {}): UserInput => ({
  username: 'kasun', full_name: 'Kasun', email: '', role: 'admin', permissions: defaultPermissions('admin'), password: 'cash123', ...over,
});
const row = async (key: ReportKey, actor: Actor, title: string, label: string) =>
  (await getReport(db, actor, key, period)).find((t) => t.title === title)!.rows.find((r) => String(r[0]).startsWith(label));

describe('Table Bill and Counter Bill', () => {
  test('are paid and printed with the bill but are not in its saved sale; the shift and the sales report show them apart', async () => {
    const id = await product();
    const saleId = await sell(id, 2, { payment: { method: 'cash', received: 500 }, extras: { table: 50, counter: 30 } });
    const bill = (await getBill(db, saleId))!;
    expect(bill).toMatchObject({ total: 280, paid: 500, subtotal: 200, balance: -220, extras: [{ label: 'counter', amount: 30 }, { label: 'table', amount: 50 }] });
    expect(await getShiftSummary(db, 1)).toMatchObject({ sales: 200, cash: 200, extras: 80, extras_cash: 80, expected_cash: 1280 });
    expect(await db.get('SELECT total_amount, payment_received, balance FROM sales')).toEqual({ total_amount: 200, payment_received: 420, balance: -220 });
    expect((await listSales(db, admin, { ...period, search: '' })).totals.total).toBe(200);
    expect((await getReport(db, admin, 'sales', period))[0].total).toEqual(['Net sales', 200]);
    expect(await row('sales', admin, 'Summary', 'Table Bill')).toEqual(['Table Bill and Counter Bill, not in sales', 80]);
    expect(await row('profit', admin, 'Profit and loss', 'Gross')).toEqual(['Gross profit', 80]);
    const text = billHtml(bill, settings).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
    expect(text).toMatch(/1\. Bun.*2\. Counter Bill.*3\. Table Bill.*Subtotal: ?Rs\.? ?280\.00.*TOTAL: ?Rs\.? ?280\.00/);
  });
  test('with card, credit and split payments', async () => {
    const id = await product();
    const extras = { table: 30, counter: 20 };
    const card = await sell(id, 1, { extras });
    const credit = await sell(id, 1, { extras, name: 'Nimal', payment: { method: 'credit' } });
    const split = await sell(id, 1, { extras, payment: { method: 'split_payment', amounts: { card: 120, cash: 40 } } });
    const saved = async (sale: number) => db.all('SELECT payment_method AS method, amount FROM sale_payments WHERE sale_id = ? ORDER BY id', [sale]);
    expect([await saved(card), await saved(credit), await saved(split)]).toEqual([[{ method: 'card', amount: 100 }], [{ method: 'credit', amount: 100 }], [{ method: 'card', amount: 100 }]]);
    expect(await getBill(db, card)).toMatchObject({ total: 150, paid: 150, balance: 0 });
    expect(await getBill(db, credit)).toMatchObject({ total: 150, paid: 0, balance: 150 });
    expect(await getBill(db, split)).toMatchObject({ total: 150, paid: 160, balance: 10 });
    expect(await db.get('SELECT remaining_amount FROM credit_bills')).toEqual({ remaining_amount: 100 });
    expect(await getShiftSummary(db, 1)).toMatchObject({ sales: 300, cash: 0, card: 200, credit: 100, extras: 150, extras_cash: 30, expected_cash: 1030 });
  });
  test('are not paid back by a return or a revert', async () => {
    const saleId = await sell(await product(), 1, { extras: { table: 50, counter: 0 } });
    const bill = await getReturnable(db, saleId);
    expect(getRefund(bill, { [bill.lines[0].sale_item_id]: 1 }).total).toBe(100);
    await revertBill(db, admin, saleId, 'card', 'Wrong');
    expect(await getShiftSummary(db, 1)).toMatchObject({ sales: 100, returns: 100, extras: 50 });
  });
  test('are on the bill before payment; wrong amounts and too little cash are refused', async () => {
    const id = await product();
    const lines = addToCart([], (await getSellable(db, id))!, 1, []);
    expect(await getProvisionalBill(db, admin, settings, {
      lines, orderType: null, table: null, orderNumber: null, billDiscount: null, waiveCharge: false, customer: { name: '', phone: '' }, extras: { table: 5, counter: 0 },
    })).toMatchObject({ total: 105, extras: [{ label: 'table', amount: 5 }] });
    await expect(sell(id, 1, { extras: { table: -5, counter: 0 } })).rejects.toThrow('valid amounts');
    await expect(sell(id, 1, { extras: { table: 5, counter: 0 }, payment: { method: 'cash', received: 100 } })).rejects.toThrow('less than the total');
  });
});

describe('sales limit', () => {
  const limited = async (salesLimit: SalesLimit, username = 'kasun') => {
    await saveUser(db, admin, newUser({ username, salesLimit }));
    return (await login(db, username, 'cash123'))!;
  };
  test('hides bills, their returns, cheques and bank lines in lists and reports, and nothing else', async () => {
    await saveAccount(db, admin, { account_type: 'bank', name: 'BOC', bank_name: '', branch: '', account_number: '', holder_name: '', opening_balance: 0, notes: '', is_active: true });
    const boc = (await db.get<{ id: number; uuid: string }>("SELECT id, uuid FROM bank_accounts WHERE name = 'BOC'"))!;
    await saveSettings(db, admin, { bank_card_sales_account: boc.uuid });
    settings = await loadSettings(db);
    const id = await product();
    const small = await sell(id, 4, { name: 'Nimal' });
    const edge = await sell(id, 40);
    const big = await sell(id, 41, { name: 'Nimal' });
    await sell(id, 50, { payment: { method: 'cheque', number: '7', bank: 'BOC', date: today } });
    await refreshCheques(db);
    const item = (await getReturnable(db, big)).lines[0].sale_item_id;
    await returnItems(db, admin, big, { quantities: { [item]: 1 }, method: 'card', reason: 'Bad' });
    const bigNumber = (await getBill(db, big))!.invoice_number!;

    const low = await limited({ mode: 'max', limit: 4000 });
    const high = await limited({ mode: 'min', limit: 4000 }, 'high');
    const list = async (actor: Actor, search = '') => (await listSales(db, actor, { ...period, search })).rows.map((r) => r.id).sort();
    expect(await list(admin)).toHaveLength(4);
    expect(await list(low)).toEqual([small, edge]);
    expect(await list(high)).toHaveLength(2);
    expect(await list(low, bigNumber)).toEqual([]);

    const net = async (actor: Actor) => (await getReport(db, actor, 'sales', period))[0].total![1];
    expect([await net(admin), await net(low), await net(high)]).toEqual([13400, 4400, 9000]);
    expect(await row('profit', low, 'Profit and loss', 'Returns')).toEqual(['Returns without tax', -0]);
    for (const key of Object.keys(REPORTS) as ReportKey[]) {
      for (const actor of [low, high]) if (canSeeReport(actor, key)) await getReport(db, actor, key, period);
    }
    // Shifts are for everyone, as on the desktop. Everything else says that bills are left out.
    expect([canSeeReport(admin, 'shifts'), canSeeReport(low, 'shifts')]).toEqual([true, true]);
    expect([(await listShifts(db, admin)).length, (await listShifts(db, low)).length]).toEqual([1, 1]);
    for (const [actor, says] of [[admin, false], [low, true]] as const) {
      const tables = await getReport(db, actor, 'sales', period);
      expect(tables[0].note === PARTIAL_NOTE).toBe(says);
      expect(reportCsv('Sales', tables).includes(PARTIAL_NOTE)).toBe(says);
      expect(reportHtml('Sales', today, tables, settings).includes(PARTIAL_NOTE)).toBe(says);
    }

    // 8500 by card, and 100 paid back
    expect((await getAccount(db, boc.id))!.balance).toBe(8400);
    expect((await getAccount(db, boc.id, low.salesLimit))!.balance).toBe(4400);
    expect(await getPassbook(db, boc.id, today, today, 50, low.salesLimit)).toMatchObject({ closing: 4400, rows: { length: 2 } });
    expect(await getPassbook(db, boc.id, today, today, 50, high.salesLimit)).toMatchObject({ closing: 4000, rows: { length: 2 } });
    const cheques = async (actor: Actor) => [(await listCheques(db, { direction: 'received', status: 'pending', search: '' }, 50, actor.salesLimit)).length,
      (await getChequeTotals(db, actor.salesLimit)).length, (await getAlerts(db, actor)).cheques];
    expect([await cheques(admin), await cheques(low), await cheques(high)]).toEqual([[1, 1, 1], [0, 0, 0], [1, 1, 1]]);
    const nimal = (await db.get<{ id: number }>("SELECT id FROM customers WHERE name = 'Nimal'"))!.id;
    expect(await getCustomer(db, nimal, low.salesLimit)).toMatchObject({ bills: 1, spent: 400 });
    expect(await listCustomerBills(db, nimal, 50, low.salesLimit)).toHaveLength(1);
    const log = async (actor: Actor) => (await getAuditLog(db, bigNumber, 200, actor.salesLimit)).length + (await getAuditLog(db, 'SALE', 200, actor.salesLimit)).filter((a) => a.target_id === bigNumber).length;
    expect(await log(admin)).toBeGreaterThan(0);
    expect(await log(low)).toBe(0);

    // Work is not limited
    expect((await getReturnable(db, big)).total).toBe(4100);
    await startShift(db, low, 0);
    await sell(id, 45, { actor: low });
    expect(await getShiftSummary(db, 2)).toMatchObject({ sales: 4500 });
  });
  test('daily: the first bills of each day, while the total stays within the limit', async () => {
    const id = await product({ stock: 5000 });
    const sales: number[] = [];
    for (const quantity of [300, 200, 200, 10]) sales.push(await sell(id, quantity));
    await db.run("UPDATE sales SET sale_date = date('now', 'localtime', '-1 day') || ' 10:00:00' WHERE id = ?", [sales[2]]);
    await db.run("UPDATE sales SET sale_date = date('now', 'localtime') || ' 00:00:0' || id WHERE id != ?", [sales[2]]);
    const actor = await limited({ mode: 'daily', limit: 50000 });
    const seen = async () => (await listSales(db, actor, { from: '2000-01-01', to: today, search: '' })).rows.map((r) => r.id).sort();
    expect(await seen()).toEqual([sales[0], sales[1], sales[2]]);
    await db.run('UPDATE sales SET deleted = 1 WHERE id = ?', [sales[0]]);
    expect(await seen()).toEqual([sales[1], sales[2], sales[3]]);
    for (const key of Object.keys(REPORTS) as ReportKey[]) if (canSeeReport(actor, key)) await getReport(db, actor, key, period);
    expect((await listSales(db, actor, { ...period, search: '', devices: 'others' })).rows).toEqual([]);
  });
  test('admin2 is made once, sees part of the bills and not some pages', async () => {
    await addAdmin2(db);
    const admin2 = (await login(db, 'admin2', 'admin2'))!;
    expect(admin2).toMatchObject({ role: 'admin', salesLimit: { mode: 'daily', limit: 60000 }, hiddenPages: ['customers', 'expenses', 'bank', 'till', 'users', 'payroll'] });
    expect([canOpen(admin2, 'can_manage_bank'), canOpen(admin2, 'can_manage_inventory'), canOpen(admin, 'can_manage_bank')]).toEqual([false, true, true]);
    expect([canSeeReport(admin2, 'bank'), canSeeReport(admin2, 'shifts'), canSeeReport(admin2, 'sales')]).toEqual([false, true, true]);
    await saveUser(db, admin, newUser());
    const kasun = (await login(db, 'kasun', 'cash123'))!;
    await expect(setUserActive(db, admin, 1, false)).rejects.toThrow('your own');
    await setUserActive(db, kasun, 1, false);
    // admin2 alone is not enough to run the shop
    await expect(setUserActive(db, { ...admin, id: 99 }, kasun.id, false)).rejects.toThrow('at least one active admin');
    expect(await deleteUser(db, kasun, admin2.id)).toBe(true);
    await addAdmin2(db);
    expect(await login(db, 'admin2', 'admin2')).toBeNull();
  });
  test('cannot be widened by the person who has it', async () => {
    const low = await limited({ mode: 'max', limit: 4000 });
    const other = await saveUser(db, low, newUser({ username: 'friend', salesLimit: null }));
    expect((await login(db, 'friend', 'cash123'))!.salesLimit).toEqual({ mode: 'max', limit: 4000 });
    await saveUser(db, low, newUser({ username: 'friend', password: '', salesLimit: null }), other);
    expect((await login(db, 'friend', 'cash123'))!.salesLimit).toEqual({ mode: 'max', limit: 4000 });
    await expect(saveUser(db, low, newUser({ salesLimit: null }), low.id)).rejects.toThrow('your own');
    await expect(saveUser(db, low, newUser({ username: 'owner', password: 'hacked1' }), 1)).rejects.toThrow('sees all bills');
    await expect(setUserActive(db, low, 1, false)).rejects.toThrow('sees all bills');
    await expect(deleteUser(db, low, 1, low.id)).rejects.toThrow('sees all bills');
    await expect(saveUser(db, admin, newUser({ username: 'x', salesLimit: { mode: 'max', limit: 0 } }))).rejects.toThrow('bill amount');
    await saveUser(db, admin, newUser({ password: '', salesLimit: null }), low.id);
    expect((await login(db, 'kasun', 'cash123'))!.salesLimit).toBeNull();
  });
});

describe('deleting a user', () => {
  test('moves every record to another user first', async () => {
    const id = await saveUser(db, admin, newUser({ role: 'cashier', permissions: defaultPermissions('cashier') }));
    const kasun = (await login(db, 'kasun', 'cash123'))!;
    await startShift(db, kasun, 100);
    const bun = await product();
    const saleId = await sell(bun, 2, { actor: kasun });
    await returnItems(db, kasun, saleId, { quantities: { [(await getReturnable(db, saleId)).lines[0].sale_item_id]: 1 }, method: 'cash', reason: 'Bad' });
    expect(await deleteUser(db, admin, id)).toBe(false);
    expect(await login(db, 'kasun', 'cash123')).not.toBeNull();
    await expect(deleteUser(db, admin, id, 1)).rejects.toThrow('both have an open shift');
    await expect(deleteUser(db, admin, id, id)).rejects.toThrow('another user');
    await closeShift(db, kasun, 0, '');
    await db.run("UPDATE sales SET updated_at = '2020-01-01T00:00:00'");
    await db.run("UPDATE stock_history SET updated_at = '2020-01-01T00:00:00'");
    expect(await deleteUser(db, admin, id, 1)).toBe(true);
    expect(await db.get('SELECT 1 AS found FROM users WHERE id = ?', [id])).toBeNull();
    expect((await getBill(db, saleId))!.cashier).toBe('Owner');
    expect(await listShifts(db, admin)).toHaveLength(2);
    expect(await db.all('PRAGMA foreign_key_check')).toEqual([]);
    for (const table of ['sales', 'sales_returns', 'shifts', 'stock_history']) expect(await db.get(`SELECT 1 AS found FROM ${table} WHERE user_id = ?`, [id])).toBeNull();
    // The cloud gets the new name for the bill, and no stock change twice
    const sent = await buildRounds(db, '2021-01-01T00:00:00');
    expect(JSON.stringify(sent)).toContain('"cashier":"owner"');
    expect(sent.flatMap((r) => (r.stock_history as unknown[] | undefined) ?? [])).toEqual([]);
    expect((await getAuditLog(db, 'USER_DELETE'))[0].details).toBe('kasun, records moved to owner');
  });
  test('works straight away without records, and keeps the last admin and oneself', async () => {
    const id = await saveUser(db, admin, newUser());
    await expect(deleteUser(db, admin, 1)).rejects.toThrow('your own');
    const kasun = (await login(db, 'kasun', 'cash123'))!;
    await setUserActive(db, admin, id, false);
    await expect(deleteUser(db, kasun, 1, id)).rejects.toThrow('at least one active admin');
    expect(await deleteUser(db, admin, id)).toBe(true);
    await saveUser(db, admin, newUser());
  });
});

describe('Store', () => {
  const item = async (id: number) => (await listStore(db)).find((i) => i.id === id)!;
  const stock = async (id: number) => (await db.get<{ stock_quantity: number }>('SELECT stock_quantity FROM products WHERE id = ?', [id]))!.stock_quantity;
  test('receives at an average cost and moves to the shop with that cost', async () => {
    const id = await product({ name: 'Red Rice Flour', stock: 5 });
    expect(await listNotInStore(db, 'flour red')).toHaveLength(1);
    await addToStore(db, admin, id);
    expect(await listNotInStore(db, '')).toEqual([]);
    await receiveIntoStore(db, admin, id, { quantity: 10, cost: 50, reference: 'INV1' });
    await receiveIntoStore(db, admin, id, { quantity: 30, cost: 70, reference: '' });
    expect(await item(id)).toMatchObject({ quantity: 40, cost: 65, value: 2600, shop: 5 });
    await countStore(db, admin, id, 38, 'Broken');
    const number = await transferToShop(db, admin, [{ id, quantity: 8 }], 'Shelf');
    expect(await item(id)).toMatchObject({ quantity: 30, cost: 65, shop: 13 });
    expect(await db.get("SELECT unit_cost, unit_price, quantity_remaining FROM stock_batches WHERE product_id = ? ORDER BY id DESC", [id])).toEqual({ unit_cost: 65, unit_price: 100, quantity_remaining: 8 });
    expect(await db.get("SELECT quantity_change FROM stock_history WHERE change_type = 'transfer_in'")).toEqual({ quantity_change: 8 });
    const [transfer] = await listTransfers(db, today, today);
    expect(transfer).toMatchObject({ transfer_number: number, products: 1, quantity: 8, value: 520, by: 'Owner', notes: 'Shelf' });
    expect(await listTransferItems(db, transfer.id)).toEqual([{ name: 'Red Rice Flour', quantity: 8, cost: 65 }]);
    const [summary, moves] = await getStoreReport(db, today, today);
    expect(summary.rows).toEqual([['Received', 40], ['Transferred to shop', 8], ['Corrections', -2]]);
    expect(moves.rows).toHaveLength(4);
    expect(await transferToShop(db, admin, [{ id, quantity: 1 }], '')).not.toBe(number);
  });
  test('a transfer that is not possible changes nothing', async () => {
    const [a, b] = [await product({ name: 'A', stock: 0, inStore: true }), await product({ name: 'B', stock: 0, inStore: true })];
    for (const id of [a, b]) await receiveIntoStore(db, admin, id, { quantity: 5, cost: 1, reference: '' });
    await expect(transferToShop(db, admin, [{ id: a, quantity: 5 }, { id: b, quantity: 6 }], '')).rejects.toThrow('B: the Store has only 5');
    expect([(await item(a)).quantity, await stock(a), (await listTransfers(db, today, today)).length]).toEqual([5, 0, 0]);
    await expect(transferToShop(db, admin, [{ id: a, quantity: 1 }, { id: a, quantity: 5 }], '')).rejects.toThrow('twice');
    await expect(transferToShop(db, admin, [{ id: a, quantity: 1.5 }], '')).rejects.toThrow('whole numbers');
    await expect(removeFromStore(db, admin, a)).rejects.toThrow('still has 5');
    await expect(deleteProduct(db, admin, a)).rejects.toThrow('Store still has');
    const cashier: Actor = { id: 1, username: 'c', role: 'cashier', permissions: defaultPermissions('cashier') };
    await expect(transferToShop(db, cashier, [{ id: a, quantity: 1 }], '')).rejects.toThrow('permission');
  });
  test('a product made in the Store is hidden until its first transfer', async () => {
    const input = { name: 'Sugar', barcode: 'SG-1', category_id: null, unit: 'KG', price: 300, cost: 250, wholesale_price: 0, min_stock_level: 2, stock: 12.5 };
    const id = await saveStoreProduct(db, admin, input);
    const sent = async () => JSON.stringify(await buildRounds(db, '2000-01-01T00:00:00')).includes('Sugar');
    expect([(await listSellable(db)).length, (await listProducts(db)).length, await sent()]).toEqual([0, 0, false]);
    expect(await item(id)).toMatchObject({ quantity: 12.5, cost: 250, store_only: 1 });
    await expect(product({ name: 'Other', barcode: 'SG-1' })).rejects.toThrow('already used by Sugar');
    await saveStoreProduct(db, admin, { ...input, name: 'White Sugar', price: 320 }, id);
    await expect(saveStoreProduct(db, admin, { ...input, unit: null, stock: 0 }, id)).rejects.toThrow('must keep a unit');
    await transferToShop(db, admin, [{ id, quantity: 2.5 }], '');
    expect(await findByBarcode(db, 'SG-1')).toMatchObject({ name: 'White Sugar', stock: 2.5, price: 320 });
    expect(await sent()).toBe(true);
    await expect(saveStoreProduct(db, admin, input, id)).rejects.toThrow('already in the shop');
    const gone = await saveStoreProduct(db, admin, { ...input, name: 'Salt', barcode: 'SA-1' });
    await removeFromStore(db, admin, gone);
    expect(await listStore(db, 'salt')).toEqual([]);
    expect(JSON.stringify(await buildRounds(db, '2000-01-01T00:00:00'))).not.toContain('Salt');
    await product({ name: 'New salt', barcode: 'SA-1' });
  });
});
