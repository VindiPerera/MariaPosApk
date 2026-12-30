import type { Database } from '@/db/database';
import { addToCart, getSellable } from '@/services/cart';
import { saveCustomer } from '@/services/customers';
import { code128, labelPage, labelsHtml } from '@/services/labels';
import { activateLicense } from '@/services/license';
import { defaultPermissions, type Actor } from '@/services/permissions';
import { saveProduct } from '@/services/products';
import { checkout } from '@/services/sales';
import { loadSettings, type Settings } from '@/services/settings';
import { startShift } from '@/services/shifts';
import { sendCreditReminder } from '@/services/sms';
import { setUpShop } from '@/services/users';
import { createTestDb } from './testDb';

const admin: Actor = { id: 1, username: 'owner', role: 'admin', permissions: defaultPermissions('admin') };
let db: Database;
let settings: Settings;
beforeEach(async () => {
  db = await createTestDb();
  await setUpShop(db, { shopName: 'Shop', restaurant: false, currencySymbol: 'Rs.', currencyCode: 'LKR', username: 'owner', password: 'secret1' });
  settings = await loadSettings(db);
});

test('barcodes follow the Code 128 rules', () => {
  // The well-known example: start B, "PJJ123C", check value 55
  expect(code128('PJJ123C').slice(-13, -7).join('')).toBe('311321');
  // Every code is 11 wide, the end is 13; digits go in pairs
  expect(code128('200012345678').reduce((a, b) => a + b)).toBe(11 * 8 + 13);
  expect(code128('12345').reduce((a, b) => a + b)).toBe(11 * 6 + 13);
  expect(() => code128('')).toThrow();
  expect(() => code128('සිංහල')).toThrow();
});

test('labels fill rows on A4, and each row is a page on a roll', () => {
  const item = { name: 'Rice <5kg>', barcode: '200012345678', price: 200, count: 7 };
  const a4 = labelsHtml([item], settings, true);
  expect(a4.match(/class="r"/g)).toHaveLength(3);
  expect(a4.match(/class="l"/g)).toHaveLength(7);
  expect(a4).not.toContain('<5kg>');
  expect(labelsHtml([item], settings, false)).not.toContain('class="p"');
  const roll = { ...settings, barcode_paper: 'roll' };
  expect(labelPage(roll)).toEqual({ width: 124, height: 30 });
  expect(labelsHtml([item], roll, true)).toContain('size: 124mm 30mm');
  expect(() => labelsHtml([{ ...item, count: 1001 }], settings, true)).toThrow('1000');
  expect(() => labelsHtml([], settings, true)).toThrow('how many');
  expect(() => labelsHtml([item], { ...settings, barcode_label_width: '100' }, true)).toThrow('too wide');
});

test('a credit reminder is sent once a day and keeps the SMS count', async () => {
  const id = await saveCustomer(db, admin, { name: 'Nimal', phone: '0771234567', email: '', address: '', notes: '' });
  const sent: Record<string, string>[] = [];
  let status = 'sent';
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    if (url.endsWith('/license/validate')) return Response.json({ token: 't', license_expires_at: null });
    sent.push(JSON.parse(init.body as string));
    return Response.json({ status, sms_credits_remaining: 41 });
  }) as typeof fetch;
  await activateLicense(db, 'shop', 'pw', 'https://cloud.example');
  await expect(sendCreditReminder(db, admin, id, settings)).rejects.toThrow('does not owe');
  await startShift(db, admin, 0);
  await saveProduct(db, admin, {
    name: 'Rice', barcode: '', category_id: null, tax_class_id: null, hsn_sac_code: '', price: 500, cost: 0, wholesale_price: 0, stock: 5,
    min_stock_level: 0, description: '', discount_type: 'none', discount_value: 0, is_unlimited: false, unit: null, expire_date: '',
    image_path: null, variants: null,
  });
  const rice = (await db.get<{ id: number }>("SELECT id FROM products WHERE name = 'Rice'"))!.id;
  await checkout(db, admin, settings, {
    lines: addToCart([], (await getSellable(db, rice))!, 1, []), orderType: null, table: null, orderNumber: null, billDiscount: null,
    waiveCharge: false, customer: { name: 'Nimal', phone: '0771234567' }, payment: { method: 'credit' },
  });
  await sendCreditReminder(db, admin, id, settings);
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({ phone: '0771234567', type: 'credit_reminder' });
  expect(sent[0].message).toMatch(/Nimal.*500.*Shop/);
  expect(sent[0].ref).toMatch(/^.{36}:\d{4}-\d\d-\d\d$/);
  expect((await loadSettings(db)).sms_credits_remaining).toBe('41');
  status = 'duplicate';
  await expect(sendCreditReminder(db, admin, id, settings)).rejects.toThrow('already reminded');
  await expect(sendCreditReminder(db, { ...admin, role: 'cashier', permissions: {} as never }, id, settings)).rejects.toThrow('not allowed');
});
