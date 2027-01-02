import { phone, path, settle, startApp } from './realApp';
import { act, fireEvent, screen } from '@testing-library/react-native';
import { Alert } from 'react-native';
import { router } from 'expo-router';
import type { Database } from '@/db/database';
import { startTrial } from '@/services/license';
import { defaultPermissions, type Actor } from '@/services/permissions';
import { saveProduct } from '@/services/products';
import { saveSettings } from '@/services/settings';
import { startShift } from '@/services/shifts';
import { saveSupplier } from '@/services/suppliers';
import { setUpShop } from '@/services/users';
import { useApp } from '@/stores/app';
import { useCart } from '@/stores/cart';
import { createTestDb } from './testDb';

jest.setTimeout(240000);
const admin: Actor = { id: 1, username: 'owner', role: 'admin', permissions: defaultPermissions('admin') };
let db: Database;
let problems: string[];
beforeEach(async () => {
  problems = [];
  globalThis.fetch = (async () => { throw new Error('offline'); }) as typeof fetch;
  for (const kind of ['error', 'warn'] as const) jest.spyOn(console, kind).mockImplementation((...args) => { problems.push(args.map(String).join(' ').slice(0, 300)); });
  jest.spyOn(Alert, 'alert').mockImplementation((_title, _text, buttons) => { buttons?.at(-1)?.onPress?.(); });
  db = await createTestDb();
  phone.db = db;
  await setUpShop(db, { shopName: 'Shop', restaurant: true, currencySymbol: 'Rs.', currencyCode: 'LKR', username: 'owner', password: 'secret1' });
  await startTrial(db);
  await startShift(db, admin, 1000);
  await saveSettings(db, admin, { delivery_charge_enabled: '1', delivery_charge_type: 'flat', delivery_charge_value: '100' });
  await saveProduct(db, admin, {
    name: 'Soap', barcode: '', category_id: null, tax_class_id: null, hsn_sac_code: '', price: 250, cost: 150, wholesale_price: 200, stock: 10, min_stock_level: 0,
    description: '', discount_type: 'none', discount_value: 0, is_unlimited: false, unit: null, expire_date: '', image_path: null, variants: null,
  });
  await act(async () => { useApp.setState({ user: admin }); useCart.getState().reset(); });
  await startApp();
});
afterEach(() => { useApp.setState({ user: null }); jest.restoreAllMocks(); });

const last = <T,>(list: T[]) => list[list.length - 1];
const press = async (target: Parameters<typeof fireEvent.press>[0]) => { await act(async () => { await fireEvent.press(target); }); await settle(250); };
const tap = (text: string | RegExp) => press(last(screen.getAllByText(text)));
const type = async (label: string | RegExp, value: string) => { await fireEvent.changeText(last(screen.getAllByLabelText(label)), value); await settle(150); };
const flip = async (label: string, on: boolean) => { await act(async () => { await fireEvent(last(screen.getAllByLabelText(label)), 'valueChange', on); }); await settle(150); };
const go = async (route: string) => { await act(async () => { router.dismissTo('/'); }); await act(async () => { router.push(route as never); }); await settle(200); };
const one = async (sql: string) => Object.values((await db.get<Record<string, number | string>>(sql))!)[0];

test('hold a delivery with its own charge, sell retail in between, then finish the first one', async () => {
  await go('/billing');
  await tap('Delivery');
  await tap('Soap');
  await go('/billing/cart');
  await tap('Change the delivery charge');
  await type('Amount', '60');
  await tap('Save');
  expect(screen.getAllByText('Pay Rs. 310.00')).toHaveLength(1);
  await tap('Hold this bill');
  expect(useCart.getState().lines).toEqual([]);

  await go('/billing');
  await tap('Retail');
  await flip('Wholesale prices for new items', true);
  await tap('Soap');
  await go('/billing/cart');
  expect(screen.queryByText('Send to kitchen')).toBeNull();
  await tap('Pay Rs. 200.00');
  expect(path()).toBe('/billing/pay'); // and no question about the kitchen
  await tap('Finish sale');
  expect(await one('SELECT total_amount FROM sales WHERE id = 1')).toBe(200);

  await go('/billing');
  await tap('Bills on hold: 1');
  await tap(/^Bill 1 •/);
  await tap('Go on with this bill');
  expect(path()).toBe('/billing/cart');
  expect(useCart.getState()).toMatchObject({ orderType: 'delivery', customCharge: { type: 'flat', value: 60 }, wholesale: false });
  await tap('Send to kitchen');
  await tap('Pay Rs. 310.00');
  await tap('Finish sale');
  expect(await db.get('SELECT total_amount, delivery_charge_amount FROM sales WHERE id = 2')).toEqual({ total_amount: 310, delivery_charge_amount: 60 });
  expect(await one('SELECT COUNT(*) FROM held_orders')).toBe(0);
  expect(await one('SELECT COUNT(*) FROM kot_tickets')).toBe(1);
  expect(problems).toEqual([]);
});

test('a charge that Settings does not have can be added, and the charge can be taken off', async () => {
  await go('/billing');
  await tap('Takeaway');
  await tap('Soap');
  await go('/billing/cart');
  await flip('Takeaway charge', true);
  await type('Percent', '');
  await tap('Fixed amount');
  await type('Amount', '30');
  await tap('Save');
  expect(screen.getAllByText('Pay Rs. 280.00')).toHaveLength(1);
  await flip('Takeaway charge', false);
  expect(screen.getAllByText('Pay Rs. 250.00')).toHaveLength(1);
  expect(problems).toEqual([]);
});

test('goods go into the Store unless the shop is chosen', async () => {
  await saveSupplier(db, admin, { name: 'Mill', contact_person: '', phone: '', email: '', address: '', notes: '' });
  const receive = async (shop: boolean) => {
    await go('/receiving/new');
    await tap('Mill');
    if (shop) await tap('Shop (direct)');
    await type('Search name or barcode', 'Soap');
    await tap('Soap');
    await type(/^Quantity/, '4');
    await tap('Save item');
    await tap('Save delivery');
  };
  await receive(false);
  expect(screen.getAllByText(/Into the Store/)).toHaveLength(1);
  expect([await one('SELECT quantity FROM warehouse_stock'), await one('SELECT stock_quantity FROM products WHERE id = 1')]).toEqual([4, 10]);
  await receive(true);
  expect([await one('SELECT quantity FROM warehouse_stock'), await one('SELECT stock_quantity FROM products WHERE id = 1')]).toEqual([4, 14]);
  expect(problems).toEqual([]);
});

test('the KOT switch of a product and the own SMS account are saved', async () => {
  await go('/inventory/1');
  await flip('KOT product (goes on kitchen tickets)', false);
  await tap('Save');
  expect(await one('SELECT kot_enabled FROM products WHERE id = 1')).toBe(0);
  await go('/settings/sms');
  await type('SMSLenz user ID', '42');
  expect(screen.getAllByText('Fill in both the user ID and the API key.')).toHaveLength(1);
  await type('SMSLenz API key', 'secret');
  await type('Bill message', 'Hello {customer_name}');
  await tap('Save');
  expect(useApp.getState().phase).toMatchObject({ settings: { sms_api_user_id: '42', sms_api_key: 'secret', sms_tpl_bill: 'Hello {customer_name}' } });
  expect(JSON.stringify(await db.all('SELECT * FROM audit_log'))).not.toContain('secret');
  expect(problems).toEqual([]);
});
