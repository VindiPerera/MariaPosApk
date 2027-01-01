import { phone, path, settle, startApp } from './realApp';
import { act, fireEvent, screen } from '@testing-library/react-native';
import { Alert, AppState } from 'react-native';
import { router } from 'expo-router';
import type { Database } from '@/db/database';
import { startTrial } from '@/services/license';
import { defaultPermissions } from '@/services/permissions';
import { saveProduct } from '@/services/products';
import { listTables } from '@/services/tableOrders';
import { saveSettings } from '@/services/settings';
import { saveUser, setUpShop } from '@/services/users';
import { useApp } from '@/stores/app';
import { useCart } from '@/stores/cart';
import { Printer } from '../modules/printer';
import { createTestDb } from './testDb';

jest.setTimeout(240000);
let db: Database;
let problems: string[];
beforeEach(() => {
  problems = [];
  jest.spyOn(AppState, 'addEventListener');
  globalThis.fetch = (async () => { throw new Error('offline'); }) as typeof fetch;
  for (const kind of ['error', 'warn'] as const) jest.spyOn(console, kind).mockImplementation((...args) => {
    const text = args.map(String).join(' ').slice(0, 400);
    if (!text.includes('overlapping act() calls')) problems.push(text); // from tapping twice at once
  });
});
afterEach(() => {
  useApp.setState({ user: null });
  jest.restoreAllMocks();
});

const last = <T,>(list: T[]) => list[list.length - 1];
/** Pages under the open one stay in the tree, so the last match is the one in front. */
const tap = async (text: string | RegExp, times = 1) => {
  const target = last(screen.getAllByText(text));
  await act(async () => { await Promise.all(Array.from({ length: times }, () => fireEvent.press(target))); });
  await settle(250);
};
const type = async (label: string | RegExp, value: string) => { await fireEvent.changeText(last(screen.getAllByLabelText(label)), value); };
const go = async (route: string) => { await act(async () => { router.dismissTo('/'); }); await act(async () => { if (route !== '/') router.push(route as never); }); await settle(150); };
const sees = (text: string | RegExp) => expect(screen.queryAllByText(text).length).toBeGreaterThan(0);
const one = async (sql: string) => Object.values((await db.get<Record<string, number>>(sql))!)[0];

test('a whole day in a new shop, only by tapping', async () => {
  db = await createTestDb();
  phone.db = db;
  await startApp();
  expect(path()).toBe('/license');
  await tap('Start free trial');
  expect(path()).toBe('/setup');

  await tap('Finish setup');
  expect(await one('SELECT COUNT(*) FROM users')).toBe(0);
  await type('Shop name', 'Test Shop');
  await type('Username', 'owner');
  await type('Password', 'secret1');
  await type('Repeat password', 'secret2');
  await tap('Finish setup');
  expect(await one('SELECT COUNT(*) FROM users')).toBe(0);
  await type('Repeat password', 'secret1');
  await tap('Finish setup', 2);
  await settle(1500);
  expect(await one("SELECT COUNT(*) FROM users WHERE username != 'admin2'")).toBe(1);
  if (path() === '/login') {
    await type('Username', 'owner');
    await type('Password', 'wrong-one');
    await tap('Sign in');
    await settle(1500);
    expect(path()).toBe('/login');
    await type('Password', 'secret1');
    await tap('Sign in');
    await settle(1500);
  }
  expect(path()).toBe('/');

  await go('/inventory/new');
  await type('Product name', 'Soap');
  await type('Selling price', 'abc');
  await tap('Save');
  expect(await one('SELECT COUNT(*) FROM products')).toBe(0);
  await type('Selling price', '250');
  await type('Cost', '150');
  await type('Opening stock', '10');
  await tap('Save', 2);
  expect(await one('SELECT COUNT(*) FROM products')).toBe(1);

  await go('/billing');
  await type('Cash in the drawer', '1000');
  await tap('Start shift', 2);
  expect(await one('SELECT COUNT(*) FROM shifts')).toBe(1);
  await tap('Soap', 3);
  await tap(/View bill/);
  expect(path()).toBe('/billing/cart');
  sees('Pay Rs. 750.00');
  await tap('+', 2);
  sees('Pay Rs. 1,250.00');
  await tap('−', 2);
  sees('Pay Rs. 750.00');
  await tap(/^Pay /);
  expect(path()).toBe('/billing/pay');
  await type('Cash received', '500');
  await tap('Finish sale');
  expect(await one('SELECT COUNT(*) FROM sales')).toBe(0);
  await type('Cash received', '1000');
  await tap('Finish sale', 2);
  expect(await one('SELECT COUNT(*) FROM sales')).toBe(1);
  expect(await one('SELECT total_amount FROM sales')).toBe(750);
  expect(path()).toBe('/billing/bill/1');
  sees(/250\.00/);
  expect(await one('SELECT stock_quantity FROM products')).toBe(7);

  await go('/billing/bill/1?copy=1');
  await tap('Return items');
  await type(/Quantity to return/, '4');
  await tap('Save return');
  expect(await one('SELECT stock_quantity FROM products')).toBe(7);
  await type(/Quantity to return/, '1');
  await type('Reason', 'Broken');
  await tap('Save return', 2);
  expect(await one('SELECT stock_quantity FROM products')).toBe(8);

  await go('/reports/sales');
  sees(/500\.00/);

  await go('/shifts');
  await type('Cash counted in the drawer', '1490');
  const ask = jest.spyOn(Alert, 'alert');
  await tap('End shift');
  const yes = ask.mock.calls[0][2]!.find((button) => button.text === 'End shift')!;
  await act(async () => { yes.onPress!(); yes.onPress!(); });
  await settle(300);
  expect(await db.get('SELECT * FROM shifts')).toMatchObject({ status: 'closed', start_amount: 1000, end_amount: 1490 });
  await go('/shifts/1');
  sees(/1,500\.00/);
  sees(/10\.00/);
  expect(problems).toEqual([]);
});

test('a table in a restaurant: kitchen ticket, more items, service charge and payment', async () => {
  db = await createTestDb();
  phone.db = db;
  await setUpShop(db, { shopName: 'Cafe', restaurant: false, currencySymbol: 'Rs.', currencyCode: 'LKR', username: 'owner', password: 'secret1' });
  await startTrial(db);
  const admin = { id: 1, username: 'owner', role: 'admin' as const, permissions: defaultPermissions('admin') };
  await saveProduct(db, admin, {
    name: 'Kottu', barcode: '', category_id: null, tax_class_id: null, hsn_sac_code: '', price: 1000, cost: 400, wholesale_price: 0, stock: 5, min_stock_level: 0,
    description: '', discount_type: 'none', discount_value: 0, is_unlimited: false, unit: null, expire_date: '', image_path: null, variants: null,
  });
  await startApp();
  await act(async () => useApp.setState({ user: admin }));
  await settle(200);
  expect(screen.queryAllByText('Tables')).toHaveLength(0);

  const flip = async (label: string) => { const box = last(screen.getAllByLabelText(label)); await fireEvent(box, 'valueChange', !box.props.value); await settle(30); };
  await go('/settings/restaurant');
  await flip('Restaurant features');
  await flip('Table service');
  await type('Number of tables', '4');
  await tap('Kitchen printer');
  await flip('Service charge (dine in)');
  await type('Amount', '10');
  await tap('Save');
  await go('/');
  sees('Tables');
  expect(await one('SELECT COUNT(*) FROM restaurant_tables')).toBe(4);

  const ask = jest.spyOn(Alert, 'alert');
  await go('/billing');
  await type('Cash in the drawer', '0');
  await tap('Start shift');
  await go('/tables');
  await tap(/^(Table )?2$/);
  await go('/billing');
  sees('Table 2');
  await tap('Kottu', 2);
  await tap(/View bill/);
  await tap('Send to kitchen', 2);
  expect(await one('SELECT COUNT(*) FROM kot_tickets')).toBe(1);
  expect(Printer!.print).toHaveBeenCalledTimes(0); // no printer is chosen: Android's own window opens
  await tap('+');
  await tap('+', 5);
  sees(/stock/i);
  await go('/billing/cart');
  await tap(/^Pay /);
  expect(ask).toHaveBeenCalledWith('Send to the kitchen first?', expect.anything(), expect.anything());
  await act(async () => { ask.mock.calls[0][2]!.find((button) => button.text === 'Send')!.onPress!(); });
  await settle(300);
  expect(await one('SELECT COUNT(*) FROM kot_tickets')).toBe(2);
  expect(path()).toBe('/billing/pay');
  await tap('Finish sale', 2);
  expect(await db.all('SELECT total_amount, table_number FROM sales')).toEqual([{ total_amount: 5500, table_number: 2 }]);
  expect(await one('SELECT stock_quantity FROM products')).toBe(0);
  expect((await listTables(db)).filter((t) => t.order_id)).toEqual([]);

  await go('/settings/restaurant');
  await flip('Restaurant features');
  await tap('Save');
  await go('/');
  expect(screen.queryAllByText('Tables')).toHaveLength(0);
  expect(problems).toEqual([]);
});

test('a discount with approval, an exchange, colors and automatic sign-out', async () => {
  db = await createTestDb();
  phone.db = db;
  await setUpShop(db, { shopName: 'Shop', restaurant: false, currencySymbol: 'Rs.', currencyCode: 'LKR', username: 'owner', password: 'secret1' });
  await startTrial(db);
  const admin = { id: 1, username: 'owner', role: 'admin' as const, permissions: defaultPermissions('admin') };
  const add = (name: string, price: number) => saveProduct(db, admin, {
    name, barcode: '', category_id: null, tax_class_id: null, hsn_sac_code: '', price, cost: 100, wholesale_price: 0, stock: 5, min_stock_level: 0,
    description: '', discount_type: 'none', discount_value: 0, is_unlimited: false, unit: null, expire_date: '', image_path: null, variants: null,
  });
  await add('Soap', 200);
  await add('Towel', 500);
  const permissions = { ...defaultPermissions('cashier'), can_apply_bill_discount: false, can_process_returns: true };
  const id = await saveUser(db, admin, { username: 'kamal', full_name: 'Kamal', email: '', role: 'cashier', permissions, password: 'secret2' });
  await saveSettings(db, admin, { theme_background: '#eaf2fb', theme_text: '#1a2a4a', auto_signout: '15' });
  await startApp();
  await tap('Forgot password?');
  expect(path()).toBe('/forgot');
  sees('Ask an admin');
  await act(async () => useApp.setState({ user: { id, username: 'kamal', role: 'cashier', permissions } }));
  await settle(200);

  await go('/billing');
  await type('Cash in the drawer', '1000');
  await tap('Start shift');
  await tap('Soap', 2);
  await tap(/View bill/);
  await tap('Bill discount');
  sees('Manager approval');
  await type('Manager username', 'owner');
  await type('Manager password', 'wrong');
  await tap('Approve');
  sees('Invalid username or password.');
  await type('Manager password', 'secret1');
  await tap('Approve', 2);
  expect(screen.queryAllByText('Manager approval')).toHaveLength(0);
  expect(useCart.getState().approvedBy).toMatchObject({ id: 1 });
  await act(async () => useCart.getState().set({ billDiscount: { type: 'flat', value: 50 } }));
  await tap(/^Pay /);
  await type('Cash received', '1000');
  await tap('Finish sale', 2);
  expect(await db.all('SELECT total_amount, user_id FROM sales')).toEqual([{ total_amount: 350, user_id: id }]);
  expect(useCart.getState().approvedBy).toBeNull();

  await go('/billing');
  await tap('Popular');
  await fireEvent.press(screen.getByLabelText('Popular: Soap'));
  await settle(200);
  expect(useCart.getState().lines).toMatchObject([{ product_name: 'Soap', quantity: 1 }]);
  await act(async () => useCart.getState().reset());

  await go('/sales/returns');
  await type('Bill number', 'NOPE');
  await tap('Find the bill');
  sees(/There is no bill NOPE/);
  await type('Bill number', (await db.get<{ n: string }>('SELECT invoice_number AS n FROM sales'))!.n);
  await tap('Find the bill');
  expect(path()).toBe('/sales/return/1');
  await type(/Quantity to return/, '1');
  await type('Reason', 'Wrong one');
  const box = last(screen.getAllByLabelText('The customer takes other items instead'));
  await fireEvent(box, 'valueChange', true);
  await tap('Add an item');
  await tap('Towel');
  await tap('OK');
  sees('1 x Towel');
  sees('Customer pays');
  await tap('Save exchange', 2);
  await settle(300);
  expect(await db.all('SELECT total_amount FROM sales ORDER BY id')).toEqual([{ total_amount: 350 }, { total_amount: 500 }]);
  expect(await one('SELECT COUNT(*) FROM sales_returns')).toBe(1);
  expect(path()).toBe('/billing/bill/2');

  // Nobody touches the phone for 16 minutes. An open bill keeps the person signed in.
  const ask = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  const wake = jest.mocked(AppState.addEventListener).mock.calls.filter(([kind]) => kind === 'change').map(([, listener]) => listener);
  const now = Date.now();
  const clock = jest.spyOn(Date, 'now').mockImplementation(() => now + 16 * 60_000);
  const lines = [{ key: 1 }] as never;
  await act(async () => { useCart.setState({ lines }); wake.forEach((listener) => listener('active')); });
  expect(useApp.getState().user).not.toBeNull();
  await act(async () => { useCart.setState({ lines: [] }); wake.forEach((listener) => listener('active')); });
  clock.mockRestore();
  expect(useApp.getState().user).toBeNull();
  expect(ask).toHaveBeenCalledWith('Signed out', expect.any(String));
  await settle(200);
  expect(path()).toBe('/login');
  expect(problems).toEqual([]);
});

test('Negombo: a weight by price, the calculator, a 2nd price and more items on a saved bill', async () => {
  db = await createTestDb();
  phone.db = db;
  await setUpShop(db, { shopName: 'Bakery', restaurant: false, currencySymbol: 'Rs.', currencyCode: 'LKR', username: 'owner', password: 'secret1' });
  await startTrial(db);
  const admin = { id: 1, username: 'owner', role: 'admin' as const, permissions: defaultPermissions('admin') };
  const base = {
    barcode: '', category_id: null, tax_class_id: null, hsn_sac_code: '', cost: 100, wholesale_price: 0, stock: 5, min_stock_level: 0, description: '',
    discount_type: 'none' as const, discount_value: 0, is_unlimited: false, unit: null, expire_date: '', image_path: null, variants: null,
  };
  await saveProduct(db, admin, { ...base, name: 'Flour', price: 400, unit: 'KG' });
  await saveProduct(db, admin, { ...base, name: 'Jam', price: 300, second: { price: 350, cost: 120, stock: 0, add: 2 } });
  await startApp();
  await type('Username', 'owner');
  await type('Password', 'secret1');
  await tap('Sign in');
  await settle(200);
  await go('/billing');
  await type('Cash in the drawer', '0');
  await tap('Start shift');

  await tap('Flour');
  await tap('250 g');
  sees(/0\.25 KG = Rs\. 100\.00/);
  await type(/Or type the price/, '500');
  sees(/1\.25 KG = Rs\. 500\.00/);
  await tap('OK');
  await tap('Jam');
  sees(/Which price/);
  await tap(/350\.00/);
  await tap('Calculator');
  for (const key of ['5', '0', 'Times', '3']) await fireEvent.press(screen.getByLabelText(key));
  await tap('Add to bill');
  sees(/Added: Item 1/);
  await tap('Close');
  expect(useCart.getState().lines.map((l) => [l.product_name, l.quantity, l.unit_price])).toEqual([['Flour', 1.25, 400], ['Jam', 1, 350], ['Item 1', 1, 150]]);
  await tap(/View bill/);
  await tap(/^Pay /);
  await tap('Finish sale', 2);
  expect(path()).toBe('/billing/bill/1');

  await tap('Add items to this bill');
  expect(path()).toBe('/billing');
  sees(/Adding to bill/);
  await tap('Jam');
  await tap(/300\.00 \(/);
  await tap(/View bill/);
  sees('New bill total');
  sees('Rs. 1,300.00');
  await tap(/^Pay /);
  expect(screen.queryAllByText('Credit')).toHaveLength(0);
  await tap('Save and finish', 2);
  expect(await db.all('SELECT total_amount AS t FROM sales')).toEqual([{ t: 1300 }]);
  expect(useCart.getState().bill).toBeNull();
  expect(problems).toEqual([]);
});
