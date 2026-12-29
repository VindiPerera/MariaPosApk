import type { Database } from '@/db/database';
import { getAuditLog } from '@/services/audit';
import { formatMoney } from '@/services/money';
import { defaultPermissions, type Actor } from '@/services/permissions';
import { loadSettings, saveSettings } from '@/services/settings';
import { createTestDb } from './testDb';

const admin: Actor = { id: 1, username: 'owner', role: 'admin', permissions: defaultPermissions('admin') };
let db: Database;
beforeEach(async () => { db = await createTestDb(); });

test('loads defaults with a random bill prefix', async () => {
  const settings = await loadSettings(db);
  expect(settings).toMatchObject({ currency_symbol: '$', bill_width: '48', bill_language: 'en' });
  expect(settings.invoice_prefix).toMatch(/^M[A-Z2-9]{3}$/);
});

test('saves changes and writes the audit log', async () => {
  await saveSettings(db, admin, { bill_name: ' My Shop ', bill_phone2: '' });
  expect(await loadSettings(db)).toMatchObject({ bill_name: 'My Shop', bill_phone2: '' });
  expect((await getAuditLog(db, 'settings'))[0]).toMatchObject({ action: 'SETTINGS_EDIT', username: 'owner' });
});

test('one bad value saves nothing, and only admins can save', async () => {
  await expect(saveSettings(db, admin, { bill_name: 'X', currency_decimals: '9' })).rejects.toThrow('0 to 4');
  expect((await loadSettings(db)).bill_name).toBe('');
  await expect(saveSettings(db, { ...admin, role: 'manager' }, { bill_name: 'X' })).rejects.toThrow('Only an admin');
});

test('variants cannot be turned off while in use, and unchanged values are not re-stamped', async () => {
  const stamp = () => db.get("SELECT value FROM app_settings WHERE key = 'variants_enabled_updated_at'");
  await saveSettings(db, admin, { variants_enabled: '0' });
  expect(await stamp()).toBeNull();
  await saveSettings(db, admin, { variants_enabled: '1' });
  expect(await stamp()).not.toBeNull();
  await db.run("INSERT INTO products (name, price, has_variants, is_active, deleted) VALUES ('Shirt', 1, 1, 1, 0)");
  await expect(saveSettings(db, admin, { variants_enabled: '0' })).rejects.toThrow('still use variants');
});

test('formats money like the desktop', () => {
  const rs = { currency_symbol: 'Rs.', currency_decimals: '0' };
  expect(formatMoney(1234567.5, rs)).toBe('Rs. 1,234,567.50');
  expect(formatMoney(-12, rs)).toBe('Rs. -12.00');
  expect(formatMoney(-0.001, rs)).toBe('Rs. 0.00');
  expect(formatMoney(1.2345, { ...rs, currency_decimals: '3' })).toBe('Rs. 1.234');
});

const activeTables = async () =>
  (await db.all<{ n: number }>('SELECT table_number AS n FROM restaurant_tables WHERE is_active = 1 ORDER BY n')).map((r) => r.n);

test('changing the table count never hides a table with an open order', async () => {
  await saveSettings(db, admin, { restaurant_table_count: '5' });
  expect(await activeTables()).toEqual([1, 2, 3, 4, 5]);
  await db.run("INSERT INTO table_orders (table_id, status) SELECT id, 'open' FROM restaurant_tables WHERE table_number = 4");
  await saveSettings(db, admin, { restaurant_table_count: '2' });
  expect(await activeTables()).toEqual([1, 2, 4]);
  await saveSettings(db, admin, { restaurant_table_count: '3' });
  expect(await activeTables()).toEqual([1, 2, 3, 4]);
});

test('checks restaurant settings', async () => {
  const save = (changes: Parameters<typeof saveSettings>[2]) => saveSettings(db, admin, changes);
  await expect(save({ restaurant_table_count: '501' })).rejects.toThrow('0 to 500');
  await expect(save({ service_charge_value: 'ten' })).rejects.toThrow('as a number');
  await expect(save({ service_charge_type: 'pct', service_charge_value: '101' })).rejects.toThrow('100%');
  await expect(save({ kot_enabled: 'yes' })).rejects.toThrow('on or off');
  await save({ service_charge_type: 'flat', service_charge_value: '150.50' });
  expect(await loadSettings(db)).toMatchObject({ service_charge_value: '150.50', takeaway_charge_value: '10' });
});
