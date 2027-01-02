import type { Database } from '@/db/database';
import { addToCart, getSellable, getTotals, lineSubtotal, listSellable, type CartLine } from '@/services/cart';
import { getCredit, saveCustomer, takeCreditPayment } from '@/services/customers';
import { sendKot } from '@/services/kot';
import { labelsHtml } from '@/services/labels';
import { activateLicense } from '@/services/license';
import { defaultPermissions, type Actor } from '@/services/permissions';
import { getProduct, saveProduct, type ProductInput } from '@/services/products';
import { billHtml } from '@/services/receipt';
import { getRefund, getReturnable } from '@/services/returns';
import { checkout, getBill, getProvisionalBill } from '@/services/sales';
import { parseWeight, usesScale } from '@/services/scale';
import { loadSettings, saveSettings, type Settings } from '@/services/settings';
import { startShift } from '@/services/shifts';
import { sendPaymentSms } from '@/services/sms';
import { setUpShop } from '@/services/users';
import { freshWeight, runScale, useScale } from '@/stores/scale';
import { Lan } from '../modules/lan';
import { createTestDb } from './testDb';

jest.mock('@/db/open', () => ({ openDatabase: jest.fn(), switchDatabase: jest.fn() }));
jest.mock('../modules/lan', () => ({ Lan: { startScale: jest.fn(async () => undefined), stopScale: jest.fn(async () => undefined), addListener: jest.fn() } }));

const admin: Actor = { id: 1, username: 'owner', role: 'admin', permissions: defaultPermissions('admin') };
let db: Database;
let settings: Settings;
beforeEach(async () => {
  db = await createTestDb();
  await setUpShop(db, { shopName: 'Bakery', restaurant: false, currencySymbol: 'Rs.', currencyCode: 'LKR', username: 'owner', password: 'secret1' });
  settings = await loadSettings(db);
  await startShift(db, admin, 0);
});
const product = (over: Partial<ProductInput> = {}) => saveProduct(db, admin, {
  name: 'Bun', barcode: '', category_id: null, tax_class_id: null, hsn_sac_code: '', price: 100, cost: 60, wholesale_price: 0, stock: 50,
  min_stock_level: 0, description: '', discount_type: 'none', discount_value: 0, is_unlimited: false, unit: null, expire_date: '', image_path: null, variants: null, ...over,
});
const packed = async (id: number, quantity: number): Promise<CartLine[]> => addToCart([], (await getSellable(db, id))!, quantity, []).map((l) => ({ ...l, is_parcel: true }));
const order = { orderType: null, table: null, orderNumber: null, billDiscount: null, waiveCharge: false, customer: { name: '', phone: '' } };

test('packing costs Rs. 20 for each one, on the bill, in the saved sale and in a refund', async () => {
  const id = await product({ discount_type: 'percentage', discount_value: 10 });
  const lines = await packed(id, 3);
  expect(lineSubtotal(lines[0])).toBe(330); // 3 x (100 + 20 - 10)
  expect(getTotals(lines, settings)).toMatchObject({ total: 330, discount: 30 });
  const provisional = await getProvisionalBill(db, admin, settings, { ...order, lines });
  const saleId = await checkout(db, admin, settings, { ...order, lines, payment: { method: 'card' } });
  const bill = (await getBill(db, saleId))!;
  for (const b of [provisional, bill]) expect(b).toMatchObject({ total: 330, subtotal: 360, discount: 30, items: [{ unit_price: 120, subtotal: 330, is_parcel: true }] });
  expect(billHtml(bill, settings).replace(/<[^>]+>/g, '')).toContain('Bun +(TA)');
  const returnable = await getReturnable(db, saleId);
  expect(getRefund(returnable, { [returnable.lines[0].sale_item_id]: 1 }).total).toBe(110);
  // The kitchen packs a whole takeaway order, so its ticket is not split
  expect((await sendKot(db, admin, lines, null)).tickets[0].items[0].is_parcel).toBe(false);
});

test('products of the category FAVOURITE come first', async () => {
  const { lastInsertRowId } = await db.run("INSERT INTO categories (name) VALUES ('Favourite')");
  await product({ name: 'Apple pie' });
  await product({ name: 'Zebra cake', category_id: lastInsertRowId });
  await product({ name: 'Bread' });
  expect((await listSellable(db)).map((p) => p.name)).toEqual(['Zebra cake', 'Apple pie', 'Bread']);
});

test('the manufactured date is saved, checked and printed on labels', async () => {
  const id = await product({ manufactured_date: '2027-01-01', expire_date: '2027-01-05' });
  const saved = (await getProduct(db, id))!;
  expect(saved.manufactured_date).toBe('2027-01-01');
  const { manufactured_date: _, ...without } = saved;
  await saveProduct(db, admin, { ...without, name: 'Bun 2' }, id);
  expect((await getProduct(db, id))!.manufactured_date).toBe('2027-01-01');
  await expect(product({ manufactured_date: '01/01/2027' })).rejects.toThrow('YYYY-MM-DD');
  await expect(product({ manufactured_date: '2027-02-01', expire_date: '2027-01-05' })).rejects.toThrow('after the expiry');
  const label = { name: 'Bun', barcode: '1234', price: 100, count: 1 };
  expect(labelsHtml([{ ...label, made: '2027-01-01', expires: '2027-01-05' }], settings, true)).toContain('MFD: 01/01/2027  EXP: 05/01/2027');
  expect(labelsHtml([{ ...label, made: '', expires: '' }], settings, true)).not.toContain('MFD');
});

test('a credit payment is texted once, and not when it is turned off', async () => {
  const id = await saveCustomer(db, admin, { name: 'Nimal', phone: '0771234567', email: '', address: '', notes: '' });
  const sent: Record<string, string>[] = [];
  let status = 'sent';
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    if (url.endsWith('/license/validate')) return Response.json({ token: 't', license_expires_at: null });
    sent.push(JSON.parse(init.body as string));
    return Response.json({ status, sms_credits_remaining: 9 });
  }) as typeof fetch;
  await activateLicense(db, 'shop', 'pw', 'https://cloud.example');
  await checkout(db, admin, settings, { ...order, lines: addToCart([], (await getSellable(db, await product()))!, 5, []), customer: { name: 'Nimal', phone: '0771234567' }, payment: { method: 'credit' } });
  const before = (await getCredit(db, id)).bills;
  const payment = { before, method: 'Cash' };
  await takeCreditPayment(db, admin, id, { amount: 200, method: 'cash', notes: '' });
  const on: Settings = { ...settings, sms_enabled: '1' };
  expect(await sendPaymentSms(db, id, payment, settings)).toBe('none');
  expect(await sendPaymentSms(db, id, payment, { ...on, sms_credit_payment_enabled: '0' })).toBe('none');
  expect(sent).toEqual([]);
  expect(await sendPaymentSms(db, id, payment, on)).toBe('sent');
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({ phone: '0771234567', type: 'credit' });
  for (const part of ['received by Bakery', `Invoice: ${before[0].invoice_number}`, 'Customer: Nimal', 'Paid now: Rs.200.00', 'Payment: Cash', 'Bill total: Rs.500.00', 'Total paid: Rs.200.00', 'Balance due: Rs.300.00']) expect(sent[0].message).toContain(part);
  status = 'insufficient_credits';
  await expect(sendPaymentSms(db, id, payment, on)).rejects.toThrow('no SMS left');
});

test('reads the lines of weighing scales', () => {
  const read = (line: string, unit: 'kg' | 'g' = 'kg') => parseWeight(line, unit);
  expect([read('  1.250 kg'), read('ST,GS,   0.500kg'), read('US,GS,+001.250kg'), read('0,75'), read('250 g'), read('250', 'g'), read('0.5 kg', 'g')]).toEqual([1.25, 0.5, 1.25, 0.75, 0.25, 0.25, 0.5]);
  expect([read('-0.010 kg'), read('ERR'), read('')]).toEqual([null, null, null]);
  expect([usesScale('KG'), usesScale('g'), usesScale(null)]).toEqual([true, false, false]);
});

test('listens to the scale until it is stopped, and forgets an old weight', async () => {
  const listeners: Record<string, (event: never) => void> = {};
  const remove = jest.fn();
  (Lan!.addListener as jest.Mock).mockImplementation((name: string, listener: (event: never) => void) => { listeners[name] = listener; return { remove }; });
  const stop = runScale(4001, 'kg');
  await new Promise((done) => setTimeout(done, 0));
  expect(Lan!.startScale).toHaveBeenCalledWith(4001);
  listeners.onScaleConnected({ count: 1 } as never);
  listeners.onScaleLine({ line: '1.5 kg' } as never);
  listeners.onScaleLine({ line: 'noise' } as never);
  expect(useScale.getState()).toMatchObject({ running: true, connected: 1, weight: 1.5 });
  expect(freshWeight()).toBe(1.5);
  useScale.setState({ at: Date.now() - 10_000 });
  expect(freshWeight()).toBeNull();
  stop();
  expect(remove).toHaveBeenCalledTimes(2);
  expect(useScale.getState()).toMatchObject({ running: false, connected: 0, weight: null });
  await expect(saveSettings(db, admin, { scale_port: '8765' })).rejects.toThrow('port');
  await saveSettings(db, admin, { scale_enabled: '1', scale_port: '4002', scale_unit: 'g' });
});
