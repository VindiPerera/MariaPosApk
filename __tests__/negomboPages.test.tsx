import { phone, path, settle, startApp } from './realApp';
import { act, fireEvent, screen } from '@testing-library/react-native';
import { Alert } from 'react-native';
import { router } from 'expo-router';
import type { Database } from '@/db/database';
import { startTrial } from '@/services/license';
import { defaultPermissions, type Actor } from '@/services/permissions';
import { saveProduct } from '@/services/products';
import { startShift } from '@/services/shifts';
import { localNow } from '@/services/time';
import { login, saveUser, setUpShop } from '@/services/users';
import { useApp } from '@/stores/app';
import { useCart } from '@/stores/cart';
import { useScale } from '@/stores/scale';
import { createTestDb } from './testDb';

jest.setTimeout(240000);
const admin: Actor = { id: 1, username: 'owner', role: 'admin', permissions: defaultPermissions('admin') };
const month = localNow().slice(0, 7);
let db: Database;
let problems: string[];
beforeEach(async () => {
  problems = [];
  globalThis.fetch = (async () => { throw new Error('offline'); }) as typeof fetch;
  for (const kind of ['error', 'warn'] as const) jest.spyOn(console, kind).mockImplementation((...args) => { problems.push(args.map(String).join(' ').slice(0, 300)); });
  // Presses the last button of every question
  jest.spyOn(Alert, 'alert').mockImplementation((_title, _text, buttons) => { buttons?.at(-1)?.onPress?.(); });
  db = await createTestDb();
  phone.db = db;
  await setUpShop(db, { shopName: 'Shop', restaurant: false, currencySymbol: 'Rs.', currencyCode: 'LKR', username: 'owner', password: 'secret1' });
  await startTrial(db);
  await startShift(db, admin, 1000);
  await saveProduct(db, admin, {
    name: 'Soap', barcode: '', category_id: null, tax_class_id: null, hsn_sac_code: '', price: 250, cost: 150, wholesale_price: 0, stock: 10, min_stock_level: 0,
    description: '', discount_type: 'none', discount_value: 0, is_unlimited: false, unit: null, expire_date: '', image_path: null, variants: null,
  });
  await act(async () => { useApp.setState({ user: admin }); useCart.getState().reset(); });
  await startApp();
});
afterEach(() => { useApp.setState({ user: null }); jest.restoreAllMocks(); });

const last = <T,>(list: T[]) => list[list.length - 1];
const press = async (target: Parameters<typeof fireEvent.press>[0]) => { await act(async () => { await fireEvent.press(target); }); await settle(250); };
const tap = (text: string | RegExp) => press(last(screen.getAllByText(text)));
const tapLabel = (label: string | RegExp) => press(last(screen.getAllByLabelText(label)));
const type = async (label: string | RegExp, value: string) => { await fireEvent.changeText(last(screen.getAllByLabelText(label)), value); await settle(150); };
const go = async (route: string) => { await act(async () => { router.dismissTo('/'); }); await act(async () => { router.push(route as never); }); await settle(200); };
const one = async (sql: string) => Object.values((await db.get<Record<string, number | string>>(sql))!)[0];

test('Table Bill and Counter Bill are typed on the bill and paid', async () => {
  await go('/billing');
  await tap('Soap');
  await go('/billing/cart');
  await tap('Table Bill / Counter Bill');
  await type('Table Bill', '40');
  await type('Counter Bill', '10');
  await tap('Save');
  await tap('Pay Rs. 300.00');
  expect(path()).toBe('/billing/pay');
  await tap('Finish sale');
  expect(await one('SELECT total_amount FROM sales')).toBe(250);
  expect(useCart.getState().extras).toEqual({ table: 0, counter: 0 });
  expect(screen.getAllByText('Table Bill  •  Rs. 40.00').length).toBeGreaterThan(0);
  expect(problems).toEqual([]);
});

test('the scale fills in the quantity of a product sold by the kilogram', async () => {
  await saveProduct(db, admin, {
    name: 'Cake', barcode: '', category_id: null, tax_class_id: null, hsn_sac_code: '', price: 1000, cost: 1, wholesale_price: 0, stock: 10, min_stock_level: 0,
    description: '', discount_type: 'none', discount_value: 0, is_unlimited: false, unit: 'KG', expire_date: '', image_path: null, variants: null,
  });
  await go('/billing');
  await tap('Cake');
  await act(async () => { useScale.setState({ running: true, connected: 1, weight: 0.5, at: Date.now() }); });
  await type(/^Quantity/, '2');
  // The same weight again does not replace what was typed
  await act(async () => { useScale.setState({ weight: 0.5, at: Date.now() }); });
  expect(last(screen.getAllByLabelText(/^Quantity/)).props.value).toBe('2');
  await act(async () => { useScale.setState({ weight: 0.75, at: Date.now() }); });
  await tap('OK');
  expect(useCart.getState().lines).toMatchObject([{ product_name: 'Cake', quantity: 0.75 }]);
  await act(async () => { useScale.setState({ running: false, connected: 0, weight: null, at: 0 }); });
  expect(problems).toEqual([]);
});

test('Store: add, receive and move to the shop', async () => {
  await go('/store');
  await tap('Add a shop product');
  await tap('Soap');
  await tap(/^Soap {1,2}•/);
  await tap('Receive stock');
  await type('Quantity received', '20');
  await type('Cost of one', '140');
  await tap('Save');
  expect(await one('SELECT quantity FROM warehouse_stock')).toBe(20);
  await tap('Transfer to shop');
  await type('Search name or barcode', 'soap');
  await tap('Soap');
  await type('Quantity to move', '5');
  await tap('Move to the shop');
  expect(path()).toBe('/store');
  expect([await one('SELECT quantity FROM warehouse_stock'), await one("SELECT stock_quantity FROM products WHERE name = 'Soap'")]).toEqual([15, 15]);
  expect(problems).toEqual([]);
});

test('Payroll: employee, leave on the calendar, adjust and finalize', async () => {
  await go('/payroll/employees/new');
  await type('Employee code', 'E1');
  await type('Full name', 'Saman');
  await type('Basic salary', '60000');
  await tap('Save');
  await go(`/payroll/attendance/1?month=${month}`);
  for (const n of [1, 2, 3, 4, 5]) await tapLabel(new RegExp(`^${month}-0${n}`));
  await tapLabel(new RegExp(`^${month}-05`));
  await tap('Overtime');
  await type('Hours of overtime', '2');
  await tapLabel(new RegExp(`^${month}-06`));
  await tap('Save');
  expect(await one("SELECT COUNT(*) FROM attendance_records WHERE status = 'absent'")).toBe(4);
  expect(await one("SELECT ot_hours FROM attendance_records WHERE status = 'present'")).toBe(2);
  await go('/payroll/run');
  await tap('Adjust');
  await type(/^Deduction/, '1000');
  await type('What for', 'Advance');
  await tap('Use this');
  await tap('Finalize');
  expect(await one('SELECT status FROM payroll_runs')).toBe('finalized');
  expect(await one('SELECT manual_deduction FROM payroll_items')).toBe(1000);
  await tap('Share payslip');
  expect(screen.queryAllByText('Adjust')).toEqual([]);
  expect(problems).toEqual([]);
});

test('admin2 is there after the start, and does not get the hidden pages', async () => {
  const admin2 = (await login(db, 'admin2', 'admin2'))!;
  await act(async () => { useApp.setState({ user: admin2 }); });
  await settle(200);
  for (const title of ['Customers', 'Expenses', 'Bank & cash', 'Till', 'Users', 'Payroll']) expect(screen.queryAllByText(title)).toEqual([]);
  for (const title of ['Billing', 'Reports', 'Shifts', 'Store', 'Settings']) expect(screen.queryAllByText(title).length).toBeGreaterThan(0);
  for (const route of ['/till', '/bank', '/users', '/payroll', '/customers', '/expenses']) { await go(route); expect(path()).toBe('/'); }
  await go('/sales');
  expect(screen.getAllByText(/Only part of the bills/).length).toBeGreaterThan(0);
  expect(problems).toEqual([]);
});

test('Users: a sales limit is saved, and a user with bills is deleted after moving them', async () => {
  const id = await saveUser(db, admin, { username: 'kasun', full_name: 'Kasun', email: '', role: 'cashier', permissions: defaultPermissions('cashier'), password: 'cash123' });
  await go(`/users/${id}`);
  await tap('Only up to');
  await type('Bill amount', '4000');
  await tap('Save');
  const kasun = (await login(db, 'kasun', 'cash123'))!;
  expect(kasun.salesLimit).toEqual({ mode: 'max', limit: 4000 });
  await db.run("INSERT INTO expenses (description, amount, expense_date, user_id) VALUES ('Tea', 5, '2027-01-01', ?)", [id]);
  await go(`/users/${id}`);
  await tap('Delete this user');
  expect(await one("SELECT COUNT(*) FROM users WHERE username = 'kasun'")).toBe(1);
  await tap('owner');
  expect(await one("SELECT COUNT(*) FROM users WHERE username = 'kasun'")).toBe(0);
  expect(await one('SELECT user_id FROM expenses')).toBe(1);
  expect(problems).toEqual([]);
});
