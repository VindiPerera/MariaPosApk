import type { Database } from '@/db/database';
import { deleteAccount, deleteEntry, getEntry, getPassbook, listAccounts, moveMoney, saveAccount, saveEntry, type AccountInput } from '@/services/bank';
import { addToCart, getPriceTiers, getSellable } from '@/services/cart';
import {
  chequeUuid, deleteCheque, getCheque, getChequeTotals, listChequeEvents, listCheques, passCheque, refreshCheques, returnCheque, saveCheque, undoCheque,
} from '@/services/cheques';
import {
  addPlan, cancelPlan, deleteExpense, deleteExpenseCategory, listExpenseCategories, listExpenses, listPlans, planDates, saveExpense, saveExpenseCategory,
} from '@/services/expenses';
import { defaultPermissions, type Actor } from '@/services/permissions';
import { saveProduct, type ProductInput } from '@/services/products';
import { reportHtml } from '@/services/receipt';
import { getProfit, getReport, REPORTS, reportCsv, type ReportKey } from '@/services/reports';
import { getReturnable, returnItems, revertBill, type RefundMethod } from '@/services/returns';
import { checkout, type CheckoutInput, type Payment } from '@/services/sales';
import { loadSettings, saveSettings, type Settings } from '@/services/settings';
import { getShiftSummary, startShift } from '@/services/shifts';
import { adjustStock } from '@/services/stock';
import { listPendingCheques, paySupplier, receiveStock, saveSupplier } from '@/services/suppliers';
import { saveTaxClass } from '@/services/taxClasses';
import { localNow } from '@/services/time';
import { setUpShop } from '@/services/users';
import { createTestDb } from './testDb';

const admin: Actor = { id: 1, username: 'owner', role: 'admin', permissions: defaultPermissions('admin') };
const cashier: Actor = { id: 1, username: 'c', role: 'cashier', permissions: defaultPermissions('cashier') };
let db: Database;
let settings: Settings;
const today = localNow().slice(0, 10);
const shift = (days: number) => new Date(Date.parse(today) + days * 86_400_000).toISOString().slice(0, 10);
const period = { from: today, to: today };
const all = { from: '2000-01-01', to: '2999-01-01' };

beforeEach(async () => {
  db = await createTestDb();
  await setUpShop(db, { shopName: 'Shop', restaurant: false, currencySymbol: 'Rs.', currencyCode: 'LKR', username: 'owner', password: 'secret1' });
  settings = await loadSettings(db);
  await startShift(db, admin, 1000);
});

const product = (over: Partial<ProductInput> = {}) => saveProduct(db, admin, {
  name: 'Rice', barcode: '', category_id: null, tax_class_id: null, hsn_sac_code: '', price: 200, cost: 150,
  wholesale_price: 0, stock: 10, min_stock_level: 0, description: '', discount_type: 'none', discount_value: 0,
  is_unlimited: false, unit: null, expire_date: '', image_path: null, variants: null, ...over,
});
const sell = async (id: number, quantity: number, payment: Payment = { method: 'cash', received: 1e6 }, over: Partial<CheckoutInput> = {}) => checkout(db, admin, settings, {
  lines: addToCart([], (await getSellable(db, id))!, quantity, await getPriceTiers(db, id)), orderType: null, table: null, orderNumber: null,
  billDiscount: null, waiveCharge: false, customer: { name: '', phone: '' }, payment, ...over,
});
const giveBack = async (saleId: number, quantity: number, method: RefundMethod = 'cash') => {
  const { lines } = await getReturnable(db, saleId);
  return returnItems(db, admin, saleId, { quantities: { [lines[0].sale_item_id]: quantity }, method, reason: 'Broken' });
};
const account = async (over: Partial<AccountInput> = {}) => {
  const input: AccountInput = { account_type: 'bank', name: 'BOC', bank_name: '', branch: '', account_number: '', holder_name: '', opening_balance: 500, notes: '', is_active: true, ...over };
  await saveAccount(db, admin, input);
  return (await listAccounts(db)).find((a) => a.name === input.name)!;
};
const balance = async (id: number) => (await listAccounts(db)).find((a) => a.id === id)!.balance;
const expense = { categoryId: null, description: 'Light bill', amount: 100, date: today, notes: '' };
const drawer = async () => (await getShiftSummary(db, 1)).expected_cash;

test('expenses: categories, drawer cash, edit and delete', async () => {
  await saveExpenseCategory(db, admin, 'Bills');
  await expect(saveExpenseCategory(db, admin, 'bills')).rejects.toThrow('already exists');
  const [{ id: categoryId }] = await listExpenseCategories(db);
  await expect(saveExpense(db, cashier, expense)).rejects.toThrow('not allowed');
  await expect(saveExpense(db, admin, { ...expense, amount: 0 })).rejects.toThrow('greater than 0');
  await expect(saveExpense(db, admin, { ...expense, amount: 5000, fromDrawer: true })).rejects.toThrow('not that much cash');
  expect((await listExpenses(db, all)).count).toBe(0);
  await saveExpense(db, admin, { ...expense, categoryId, fromDrawer: true });
  expect(await drawer()).toBe(900);
  const { rows: [row] } = await listExpenses(db, period);
  expect(row).toMatchObject({ category: 'Bills', amount: 100, repeats: 0 });
  await saveExpense(db, admin, { ...expense, categoryId, amount: 120 }, row.id);
  expect(await listExpenses(db, { ...period, categoryId, search: 'light' })).toMatchObject({ count: 1, total: 120 });
  await expect(deleteExpenseCategory(db, admin, categoryId)).rejects.toThrow('has expenses');
  await deleteExpense(db, admin, row.id);
  await deleteExpenseCategory(db, admin, categoryId);
  await saveExpenseCategory(db, admin, 'Bills'); // a deleted name can be used again
  expect(await listExpenseCategories(db)).toHaveLength(1);
});

test('repeating expenses count from their day and can be stopped', async () => {
  const base = { range: 'monthly' as const, date: '2027-01-31', periods: 4, endDate: '' };
  expect(planDates(base)).toEqual(['2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30']);
  expect(planDates({ ...base, range: 'yearly', date: '2028-02-29', periods: 2 })).toEqual(['2028-02-29', '2029-02-28']);
  expect(planDates({ ...base, range: 'weekly', periods: 2 })).toEqual(['2027-01-31', '2027-02-07']);
  expect(planDates({ ...base, range: 'custom', endDate: '2027-02-02' })).toHaveLength(3);
  expect(() => planDates({ ...base, range: 'custom', endDate: '2027-01-01' })).toThrow('before');
  expect(() => planDates({ ...base, periods: 0 })).toThrow('how many');
  expect(() => planDates({ ...base, periods: 5000 })).toThrow('up to');
  await addPlan(db, admin, { ...expense, range: 'weekly', date: shift(-7), periods: 4, endDate: '' });
  expect(await listExpenses(db, all)).toMatchObject({ count: 2, total: 200 });
  expect(await listPlans(db)).toMatchObject([{ total: 4, posted: 2, next: shift(7), status: 'active' }]);
  expect((await getProfit(db, all)).expenses).toBe(200);
  await cancelPlan(db, admin, 1);
  expect(await listPlans(db)).toMatchObject([{ posted: 2, next: null, status: 'cancelled' }]);
  expect(await listExpenses(db, all)).toMatchObject({ count: 2 });
  await expect(cancelPlan(db, admin, 1)).rejects.toThrow('already stopped');
});

test('accounts, entries, transfers and the till keep right balances', async () => {
  const boc = await account();
  const [cash] = await listAccounts(db);
  expect(cash).toMatchObject({ is_system: 1, balance: 0 });
  await expect(account({ name: 'boc' })).rejects.toThrow('already exists');
  await expect(saveAccount(db, cashier, { ...boc, is_active: true })).rejects.toThrow('not allowed');
  await expect(deleteAccount(db, admin, cash.id)).rejects.toThrow('cannot be deleted');
  await expect(saveAccount(db, admin, { ...cash, is_active: false }, cash.id)).rejects.toThrow('cannot be turned off');
  const entry = { type: 'deposit' as const, amount: 300, day: shift(-3), reference: '', description: '' };
  await saveEntry(db, admin, boc.id, entry);
  await expect(saveEntry(db, admin, boc.id, { ...entry, day: shift(2) })).rejects.toThrow('future');
  await saveEntry(db, admin, boc.id, { ...entry, type: 'bank_charge', amount: 25, day: today });
  const book = await getPassbook(db, boc.id, today, today);
  expect(book).toMatchObject({ opening: 800, money_in: 0, money_out: 25, closing: 775, rows: [{ balance: 775 }] });
  const charge = (await getEntry(db, book.rows[0].id))!;
  await saveEntry(db, admin, boc.id, { ...entry, type: 'interest', amount: 25, day: charge.day }, charge.id);
  expect(await balance(boc.id)).toBe(825);
  await moveMoney(db, admin, { from: boc.id, to: cash.id, amount: 100, day: today, reference: '', description: '' });
  expect([await balance(boc.id), await balance(cash.id)]).toEqual([725, 100]);
  await deleteEntry(db, admin, (await getPassbook(db, cash.id, today, today)).rows[0].id);
  expect([await balance(boc.id), await balance(cash.id)]).toEqual([825, 0]);
  await moveMoney(db, admin, { from: 'till', to: boc.id, amount: 400, day: today, reference: '', description: 'Night' });
  await moveMoney(db, admin, { from: boc.id, to: 'till', amount: 50, day: today, reference: '', description: '' });
  expect([await balance(boc.id), await drawer()]).toEqual([1175, 650]);
  const till = (await getPassbook(db, boc.id, today, today)).rows[0];
  await expect(deleteEntry(db, admin, till.id)).rejects.toThrow('cannot be deleted here');
  await expect(moveMoney(db, admin, { from: 'till', to: boc.id, amount: 651, day: today, reference: '', description: '' })).rejects.toThrow('not that much');
  expect(await balance(boc.id)).toBe(1175);
  await expect(deleteAccount(db, admin, boc.id)).rejects.toThrow('has entries');
});

test('card and transfer sales go to the chosen account, and their refunds come out of it', async () => {
  const rice = await product();
  const boc = await account({ opening_balance: 0 });
  await sell(rice, 1, { method: 'card' });
  expect(await balance(boc.id)).toBe(0); // no account chosen yet
  await saveSettings(db, admin, { bank_card_sales_account: boc.uuid });
  const saleId = await sell(rice, 2, { method: 'split_payment', amounts: { cash: 100, card: 300 } });
  await sell(rice, 1, { method: 'bank_transfer', reference: 'x' });
  expect(await balance(boc.id)).toBe(300);
  await giveBack(saleId, 1, 'card');
  expect(await balance(boc.id)).toBe(100);
  await giveBack(saleId, 1);
  expect(await balance(boc.id)).toBe(100);
});

test('cheques: found, passed, undone, returned and never listed twice', async () => {
  expect(chequeUuid('sale', 'abc')).toBe('d45be166-5bb6-5484-82ac-a9910d5acd21'); // the desktop's own value
  const rice = await product();
  const boc = await account();
  await sell(rice, 1, { method: 'cheque', number: '778', bank: 'HNB', date: '2027-02-01' }, { customer: { name: 'Nimal', phone: '' } });
  const supplierId = await saveSupplier(db, admin, { name: 'Lanka', contact_person: '', phone: '', email: '', address: '', notes: '' });
  const cheque = (amount: number) => ({ amount, method: 'cheque' as const, chequeDate: '2027-03-01', notes: '', fromDrawer: false });
  await receiveStock(db, admin, {
    supplierId, receivedOn: today, reference: '', notes: '', payment: cheque(400),
    lines: [{ productId: rice, name: 'Rice', quantity: 10, unitCost: 100, unitPrice: 200, lot: '', expiry: '' }],
  });
  await paySupplier(db, admin, supplierId, cheque(600));
  await refreshCheques(db);
  await refreshCheques(db);
  const [received] = await listCheques(db, { direction: 'received', status: 'pending', search: '' });
  expect(received).toMatchObject({ party: 'Nimal', cheque_no: '778', bank_name: 'HNB', cheque_date: '2027-02-01', amount: 200, notes: expect.stringContaining('Invoice') });
  const issued = await listCheques(db, { direction: 'issued', status: 'pending', search: 'lanka' });
  expect(issued.map((c) => [c.source_type, c.amount, c.cheque_date]).sort()).toEqual([
    ['supplier_credit_payment', 600, '2027-03-01'], ['supplier_payment', 400, '2027-03-01'],
  ]);
  expect(await getChequeTotals(db)).toEqual([
    { direction: 'issued', count: 2, total: 1000, due: 0 }, { direction: 'received', count: 1, total: 200, due: 0 },
  ]);

  await passCheque(db, admin, received.id, boc.id, today);
  await expect(passCheque(db, admin, received.id, boc.id, today)).rejects.toThrow('already finished');
  expect(await balance(boc.id)).toBe(700);
  const [line] = (await getPassbook(db, boc.id, today, today)).rows;
  await expect(deleteEntry(db, admin, line.id)).rejects.toThrow('cannot be deleted here');
  await undoCheque(db, admin, received.id);
  expect(await balance(boc.id)).toBe(500);
  await returnCheque(db, admin, received.id, 'No money');
  expect(await getCheque(db, received.id)).toMatchObject({ status: 'bounced', entry_uuid: null });
  expect((await listChequeEvents(db, received.uuid)).map((e) => e.action).sort()).toEqual(['bounced', 'cleared', 'registered', 'undone']);
  await expect(deleteCheque(db, admin, received.id)).rejects.toThrow('already finished');

  // The supplier page and the cheque list agree
  const delivery = issued.find((c) => c.source_type === 'supplier_payment')!;
  await passCheque(db, admin, delivery.id, boc.id, today);
  expect(await balance(boc.id)).toBe(100);
  expect(await listPendingCheques(db, supplierId)).toEqual([]);
  await undoCheque(db, admin, delivery.id);
  expect(await listPendingCheques(db, supplierId)).toHaveLength(1);
});

test('a cheque typed by hand can be edited and deleted while it waits', async () => {
  const input = { direction: 'received' as const, party: 'Kamal', cheque_no: '1', bank_name: '', cheque_date: today, amount: 50, notes: '' };
  await expect(saveCheque(db, admin, { ...input, cheque_no: '' })).rejects.toThrow('number');
  await saveCheque(db, admin, input);
  const [{ id }] = await listCheques(db, { direction: 'received', status: 'pending', search: '' });
  await saveCheque(db, admin, { ...input, amount: 60 }, id);
  expect(await getChequeTotals(db)).toEqual([{ direction: 'received', count: 1, total: 60, due: 1 }]);
  await deleteCheque(db, admin, id);
  expect(await getChequeTotals(db)).toEqual([]);
});

test('profit leaves out tax, counts returns and expenses, and shows a loss', async () => {
  await saveTaxClass(db, admin, { name: 'VAT', rate: 10, split_mode: 'none', is_default: true });
  const rice = await product();
  const saleId = await sell(rice, 4, undefined, { billDiscount: { type: 'flat', value: 80 } }); // 800 + 80 tax - 80
  expect(await getProfit(db, period)).toMatchObject({ sales: 720, cost: 600, gross: 120, net: 120 });
  await revertBill(db, admin, saleId, 'cash', 'Mistake');
  expect(await getProfit(db, period)).toMatchObject({ sales: 720, returns: 720, cost: 0, net: 0 });
  await sell(rice, 1);
  await saveExpense(db, admin, expense);
  const boc = await account();
  await saveEntry(db, admin, boc.id, { type: 'interest', amount: 10, day: today, reference: '', description: '' });
  await saveEntry(db, admin, boc.id, { type: 'bank_charge', amount: 4, day: today, reference: '', description: '' });
  await saveEntry(db, admin, boc.id, { type: 'deposit', amount: 9999, day: today, reference: '', description: '' });
  expect(await getProfit(db, period)).toMatchObject({ gross: 50, expenses: 100, interest: 10, charges: 4, net: -44 });
  expect(await getProfit(db, { from: '2020-01-01', to: '2020-01-02' })).toMatchObject({ sales: 0, net: 0 });
});

test('every report adds up, prints and saves', async () => {
  const rice = await product({ min_stock_level: 8 });
  const tea = await product({ name: '=Tea, "green"', price: 50, cost: 20 });
  const saleId = await sell(rice, 3, { method: 'split_payment', amounts: { cash: 200, card: 400 } }, { customer: { name: 'Nimal', phone: '1' } });
  await sell(tea, 2);
  await giveBack(saleId, 1);
  await adjustStock(db, admin, tea, 'damage', 1, 'Wet');
  await saveExpense(db, admin, expense);
  const report = async (key: ReportKey) => getReport(db, admin, key, period);
  const [summary, payments, days, cashiers] = await report('sales');
  expect(summary.total).toEqual(['Net sales', 500]);
  expect(payments.rows).toEqual([['Card', 1, 400], ['Cash', 2, 300]]);
  expect(days.rows).toEqual([[today, 2, 700, -200, 500]]);
  expect(cashiers.rows).toEqual([[expect.any(String), 2, 700]]);
  const [, products] = await report('products');
  expect(products.rows[0]).toEqual(['=Tea, "green"', 2, 100, 40, 60]);
  expect(products.total).toEqual(['Total', null, 500, 340, 160]);
  expect((await report('customers'))[0].rows).toEqual([['Nimal', '1', 1, 400, 0]]);
  expect((await report('stock'))[0].total).toEqual(['Total', null, 1340, 1950]); // 8 x 150 + 7 x 20, 8 x 200 + 7 x 50
  expect((await report('reorder'))[0].rows).toEqual([['Rice', '', 8, 8, 3, 0]]);
  expect((await report('losses'))[0].rows).toEqual([['=Tea, "green"', 'Damage', 1, 20]]);
  expect((await report('expenses'))[0].total).toEqual(['Total', 100]);
  for (const key of Object.keys(REPORTS) as ReportKey[]) {
    const tables = await report(key);
    for (const t of tables) for (const r of [...t.rows, ...(t.total ? [t.total] : [])]) expect(r).toHaveLength(t.columns.length);
    expect(reportHtml(key, today, tables, settings)).toContain('</html>');
    await expect(getReport(db, cashier, key, period)).rejects.toThrow('not allowed');
  }
  const csv = reportCsv('Products', await report('products'));
  expect(csv).toContain('"\'=Tea, ""green""",2,100,40,60');
  await expect(getReport(db, { ...admin, role: 'manager', permissions: defaultPermissions('manager') }, 'bank', period)).rejects.toThrow('not allowed');
});
