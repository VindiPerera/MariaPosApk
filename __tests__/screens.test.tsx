import { pageNames, pages, path, phone, errorsShown, settle, startApp } from './realApp';
import { screen } from '@testing-library/react-native';
import { router } from 'expo-router';
import { act } from 'react';
import type { Database } from '@/db/database';
import { moveMoney, saveAccount, saveEntry } from '@/services/bank';
import { addToCart, getPriceTiers, getSellable } from '@/services/cart';
import { saveCategory } from '@/services/categories';
import { refreshCheques, saveCheque } from '@/services/cheques';
import { saveCustomer, takeCreditPayment } from '@/services/customers';
import { addPlan, saveExpense, saveExpenseCategory } from '@/services/expenses';
import { sendKot } from '@/services/kot';
import { startTrial } from '@/services/license';
import { addPromoCode } from '@/services/loyalty';
import { saveEmployee, saveSalaries, getSalaries } from '@/services/payroll';
import { can, defaultPermissions, type Actor, type Role } from '@/services/permissions';
import { saveProduct, type ProductInput } from '@/services/products';
import { REPORTS } from '@/services/reports';
import { returnItems } from '@/services/returns';
import { checkout, type Payment } from '@/services/sales';
import { loadSettings, saveSettings } from '@/services/settings';
import { addTillEntry, closeShift, startShift } from '@/services/shifts';
import { adjustStock } from '@/services/stock';
import { addToStore, receiveIntoStore, transferToShop } from '@/services/store';
import { receiveStock, saveSupplier } from '@/services/suppliers';
import { listTables } from '@/services/tableOrders';
import { saveTaxClass } from '@/services/taxClasses';
import { localNow } from '@/services/time';
import { saveUser, setUpShop } from '@/services/users';
import { saveWastage } from '@/services/wastage';
import { useApp } from '@/stores/app';
import { useCart } from '@/stores/cart';
import { createTestDb } from './testDb';

const today = localNow().slice(0, 10);
const user = (role: Role, id = 1): Actor => ({ id, username: id === 1 ? 'owner' : role, role, permissions: defaultPermissions(role) });
const admin = user('admin');
let db: Database;
let problems: string[];
let delivery: string | number;

async function emptyShop(restaurant: boolean) {
  db = await createTestDb();
  await setUpShop(db, { shopName: 'QA Shop', restaurant, currencySymbol: 'Rs.', currencyCode: 'LKR', username: 'owner', password: 'secret1' });
  await startTrial(db);
  phone.db = db;
}
const product = (over: Partial<ProductInput>) => saveProduct(db, admin, {
  name: 'Rice', barcode: '', category_id: 1, tax_class_id: null, hsn_sac_code: '', price: 200, cost: 150, wholesale_price: 180, stock: 50,
  min_stock_level: 3, description: '', discount_type: 'none', discount_value: 0, is_unlimited: false, unit: null, expire_date: today,
  image_path: null, variants: null, ...over,
});
const idOf = async (name: string) => (await db.get<{ id: number }>('SELECT id FROM products WHERE name = ?', [name]))!.id;
const linesOf = async (name: string, quantity: number) => {
  const id = await idOf(name);
  return addToCart([], (await getSellable(db, id))!, quantity, await getPriceTiers(db, id));
};
const sell = async (name: string, quantity: number, payment: Payment, customer = { name: '', phone: '' }) => checkout(db, admin, await loadSettings(db), {
  lines: await linesOf(name, quantity), orderType: 'takeaway', table: null, orderNumber: null, billDiscount: null, waiveCharge: false, customer, payment,
});

/** A shop that has used every part of the app. */
async function busyShop() {
  await emptyShop(true);
  await saveSettings(db, admin, {
    variants_enabled: '1', table_management_enabled: '1', restaurant_table_count: '3', kot_enabled: '1', kot_print_separately: '1', loyalty_enabled: '1',
    service_charge_enabled: '1', takeaway_charge_enabled: '1', waiter_api_enabled: '1', waiter_api_pin: '123456', printer_address: 'P', printer_name: 'Printer',
    kitchen_printer_address: 'K', kitchen_printer_name: 'Kitchen', printer_drawer: '1',
  });
  await startShift(db, admin, 1000);
  await saveCategory(db, admin, 'Food');
  await saveTaxClass(db, admin, { name: 'VAT', rate: 18, split_mode: 'none', is_default: true } as never);
  await product({});
  await product({ name: 'Fish', unit: 'kg', price: 1000 });
  await product({ name: 'Shirt', variants: [{ path: [['Size', 'S']], barcode: '', price: 100, cost: 60, wholesale_price: 0, min_stock_level: 0, stock: 5, is_active: true }] });
  const customer = await saveCustomer(db, admin, { name: 'Nimal', phone: '0771234567', email: '', address: '', notes: '' });
  const nimal = { name: 'Nimal', phone: '0771234567' };
  const sale = await sell('Rice', 3, { method: 'cash', received: 5000 });
  await sell('Rice', 2, { method: 'credit' }, nimal);
  await sell('Fish', 0.5, { method: 'cheque', number: '123', bank: 'BOC', date: today });
  await sell('Fish', 0.25, { method: 'card' });
  await takeCreditPayment(db, admin, customer, { amount: 50, method: 'cash', notes: '' });
  const item = (await db.get<{ id: number }>('SELECT id FROM sale_items WHERE sale_id = ?', [sale]))!.id;
  await returnItems(db, admin, sale, { quantities: { [item]: 1 } as never, method: 'cash', reason: 'Bad' });
  const supplier = await saveSupplier(db, admin, { name: 'Lanka Foods', contact_person: '', phone: '0112', email: '', address: '', notes: '' });
  delivery = await receiveStock(db, admin, {
    supplierId: supplier, lines: [{ productId: await idOf('Rice'), name: 'Rice', quantity: 10, unitCost: 150, unitPrice: 210, lot: 'L1', expiry: today }],
    receivedOn: today, reference: 'R1', notes: '', payment: { amount: 500, method: 'cheque', chequeDate: today, notes: '', fromDrawer: false },
  });
  await adjustStock(db, admin, await idOf('Rice'), 'damage', 1, 'Broken');
  await saveWastage(db, admin, { productId: await idOf('Fish'), quantity: 0.2, reason: 'Spoiled', notes: '' });
  await saveExpenseCategory(db, admin, 'Rent');
  const expense = { categoryId: 1, description: 'Rent', amount: 100, date: today, notes: '' };
  await saveExpense(db, admin, expense);
  await addPlan(db, admin, { ...expense, range: 'monthly', periods: 3, endDate: '' });
  await saveAccount(db, admin, { account_type: 'bank', name: 'BOC', bank_name: 'BOC', branch: '', account_number: '', holder_name: '', opening_balance: 100, notes: '', is_active: true });
  const account = (await db.get<{ id: number }>("SELECT id FROM bank_accounts WHERE name = 'BOC'"))!.id;
  await saveEntry(db, admin, account, { type: 'deposit', amount: 10, day: today, reference: '', description: '' });
  await moveMoney(db, admin, { from: 'till', to: account, amount: 20, day: today, reference: '', description: '' });
  await saveCheque(db, admin, { direction: 'received', party: 'X', cheque_no: '9', bank_name: 'BOC', cheque_date: today, amount: 5, notes: '' } as never);
  await refreshCheques(db);
  await addPromoCode(db, admin, { code: 'TEN', discount_type: 'pct', discount_value: 10, usage_limit: 0, valid_from: today, valid_to: today });
  await addTillEntry(db, admin, 'Cash In', 100, 'Change');
  await saveUser(db, admin, { username: 'cashier', full_name: 'QA Person', email: '', role: 'cashier', permissions: defaultPermissions('cashier'), password: 'cash123' });
  await db.run("INSERT INTO cloud_sales (invoice_number, sale_date, cashier, total_amount, payment_method, items) VALUES ('1', '2026-01-01 10:00:00', 'x', 5, 'cash', '[{\"product_name\":\"Tea\",\"quantity\":1,\"unit_price\":5}]')");
  await addToStore(db, admin, await idOf('Rice'));
  await receiveIntoStore(db, admin, await idOf('Rice'), { quantity: 20, cost: 140, reference: 'S1' });
  await transferToShop(db, admin, [{ id: await idOf('Rice'), quantity: 5 }], 'Shelf');
  await saveEmployee(db, admin, {
    employee_code: 'E1', full_name: 'Saman', contact_number: '', department: '', designation: 'Baker', date_of_joining: '', basic_salary: 60000, allowances: 5000,
    bank_name: '', bank_account_number: '', bank_account_name: '', notes: '',
  });
  await saveSalaries(db, admin, today.slice(0, 7), (await getSalaries(db, today.slice(0, 7))).items);
  const [table] = await listTables(db);
  await sendKot(db, admin, await linesOf('Rice', 2), { id: table.id, number: table.table_number });
}

const PARAMS: Record<string, string[]> = {
  'bank/entry/[id]': ['bank/entry/new?account=1'], 'bank/cheques/edit': ['bank/cheques/edit?direction=received', 'bank/cheques/edit?id=1'],
  'billing/bill/[id]': ['billing/bill/1', 'billing/bill/2?copy=1'], 'reports/[key]': Object.keys(REPORTS).map((k) => `reports/${k}`),
};
const WITH_NEW = ['bank/account/[id]', 'customers/[id]', 'expenses/[id]', 'inventory/[id]', 'payroll/employees/[id]', 'store/product/[id]', 'suppliers/edit/[id]', 'users/[id]', 'wastage/[id]'];
const OTHER_START = ['_layout', 'license', 'connect', 'setup', 'restore', 'login', 'forgot', 'waiter/index', 'waiter/[id]'];
const routes = pageNames.filter((n) => !OTHER_START.includes(n)).flatMap((name) =>
  (PARAMS[name] ?? (WITH_NEW.includes(name) ? [name.replace('[id]', 'new'), name.replace('[id]', '1')] : [name.replace('[id]', '1')]))
    .map((r) => `/${r}`.replace(/\/index$/, '') || '/'));

async function open(actor: Actor) {
  await act(async () => { useApp.setState({ user: actor }); useCart.getState().reset(); });
  await startApp();
}
async function visit(route: string): Promise<string[]> {
  problems = [];
  await act(async () => router.push(route as never));
  await settle();
  const found = [...problems, ...errorsShown()];
  if (screen.queryByText('Something went wrong')) found.push(`crashed: ${screen.container.queryAll((n) => String(n.type) === 'Text').map((n) => n.children.join('')).join(' | ')}`);
  return found;
}
beforeEach(() => {
  problems = [];
  globalThis.fetch = (async () => { throw new Error('offline'); }) as typeof fetch;
  for (const kind of ['error', 'warn'] as const) jest.spyOn(console, kind).mockImplementation((...args) => { problems.push(`${kind}: ${args.map(String).join(' ').slice(0, 400)}`); });
});
afterEach(() => jest.restoreAllMocks());
// Loading every page's code takes long on a slow computer.
jest.setTimeout(240000);
beforeAll(() => { pages(); });

const openAll = async (list: string[]) => {
  const result: Record<string, string[]> = {};
  for (const route of list) {
    const started = Date.now();
    const found = await visit(route);
    if (process.env.QA_TIMES) process.stderr.write(`${Date.now() - started} ms ${route}\n`);
    if (path() !== route.split('?')[0]) found.push(`opened ${path()}`);
    if (found.length) result[route] = found;
    await act(async () => { if (router.canGoBack()) router.back(); });
  }
  return result;
};

test('every page opens in a busy shop, without an error', async () => {
  await busyShop();
  await open(admin);
  expect(await openAll(routes.map((r) => (r === '/receiving/1' ? `/receiving/${delivery}` : r)))).toEqual({});
});

test('every list page opens in a new, empty shop', async () => {
  await emptyShop(false);
  await open(admin);
  expect(await openAll(routes.filter((r) => !/\/1(\?|$)|bill\/2|edit\?id/.test(r)))).toEqual({});
});

test('a page for something that was deleted says so and does not crash', async () => {
  await emptyShop(true);
  await startShift(db, admin, 0);
  await open(admin);
  const result = await openAll(routes.filter((r) => /\/1(\?|$)/.test(r)));
  expect(Object.values(result).flat().filter((p) => /crashed|undefined|null|NaN|error:/.test(p))).toEqual([]);
});

test.each(['manager', 'accountant', 'cashier', 'others'] as const)('%s only opens the pages of that role', async (role) => {
  await busyShop();
  if (role !== 'cashier') await saveUser(db, admin, { username: role, full_name: 'QA Person', email: '', role, permissions: defaultPermissions(role), password: 'cash123' });
  const actor = user(role, (await db.get<{ id: number }>('SELECT id FROM users WHERE username = ?', [role]))!.id);
  await startShift(db, actor, 0);
  await open(actor);
  const opened: string[] = [];
  for (const route of ['/settings', '/users', '/inventory', '/receiving', '/wastage', '/store', '/payroll', '/customers', '/credit', '/reports', '/expenses', '/bank', '/sales/return/1', '/sales/returns', '/billing/prices', '/billing']) {
    expect(await visit(route)).toEqual([]);
    if (path() === route) opened.push(route);
    await act(async () => { if (router.canGoBack()) router.back(); });
  }
  const allowed = ([['/users', 'can_manage_users'], ['/inventory', 'can_manage_inventory'], ['/receiving', 'can_manage_inventory'], ['/wastage', 'can_manage_inventory'], ['/store', 'can_manage_inventory'], ['/payroll', 'can_manage_payroll'],
    ['/customers', 'can_manage_customers'], ['/credit', 'can_access_credit'], ['/reports', 'can_view_reports'], ['/expenses', 'can_manage_expenses'],
    ['/bank', 'can_manage_bank'], ['/sales/return/1', 'can_process_returns'], ['/sales/returns', 'can_process_returns']] as const).filter(([, key]) => can(actor, key)).map(([r]) => r);
  expect(opened).toEqual([...allowed, '/billing/prices', '/billing']);
});

test('works when the shift is closed', async () => {
  await busyShop();
  await closeShift(db, admin, 0, '');
  await open(admin);
  expect(await openAll(['/billing', '/till', '/shifts', '/tables', '/credit/1', '/shifts/1'])).toEqual({});
});
