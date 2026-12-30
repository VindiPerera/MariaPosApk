import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Database } from '@/db/database';
import { adoptBackup, copyBackup, needsBackup, readBackupInfo, writeBackup } from '@/services/backup';
import { addToCart, getSellable } from '@/services/cart';
import { getLicenseStatus, startTrial } from '@/services/license';
import { defaultPermissions, type Actor } from '@/services/permissions';
import { saveProduct } from '@/services/products';
import { checkout } from '@/services/sales';
import { loadSettings, saveSettings } from '@/services/settings';
import { startShift } from '@/services/shifts';
import { login, setUpShop } from '@/services/users';
import { openFileDb } from './fileDb';

const admin: Actor = { id: 1, username: 'owner', role: 'admin', permissions: defaultPermissions('admin') };
const PASSWORD = "it's a secret";
const KEY = `x'${'ab'.repeat(32)}'`;
const PHOTO = new Uint8Array([0xff, 0xd8, 0, 1, 2, 0xff]);
let folder: string;
let open: { db: Database; close: () => Promise<void> }[];
const file = (name: string) => join(folder, name);
const start = async (name: string) => { const found = await openFileDb(file(name), KEY); open.push(found); return found.db; };
const none = async () => undefined;

const sell = async (db: Database) => {
  const { id } = (await db.get<{ id: number }>("SELECT id FROM products WHERE name = 'Rice'"))!;
  const sale = await checkout(db, admin, await loadSettings(db), {
    lines: addToCart([], (await getSellable(db, id))!, 1, []), orderType: null, table: null, orderNumber: null, billDiscount: null,
    waiveCharge: false, customer: { name: '', phone: '' }, payment: { method: 'cash', received: 200 },
  });
  return (await db.get<{ invoice_number: string }>('SELECT invoice_number FROM sales WHERE id = ?', [sale]))!.invoice_number;
};
async function shop(name: string) {
  const db = await start(name);
  await setUpShop(db, { shopName: 'My Shop', restaurant: false, currencySymbol: 'Rs.', currencyCode: 'LKR', username: 'owner', password: 'secret1' });
  await startShift(db, admin, 0);
  await saveProduct(db, admin, {
    name: 'Rice', barcode: '', category_id: null, tax_class_id: null, hsn_sac_code: '', price: 200, cost: 150, wholesale_price: 0, stock: 10,
    min_stock_level: 0, description: '', discount_type: 'none', discount_value: 0, is_unlimited: false, unit: null, expire_date: '',
    image_path: 'rice.jpg', variants: null,
  });
  return db;
}
const backUp = (db: Database, actor = admin, password = PASSWORD) => writeBackup(db, actor, file('b.mariapos'), password, async (name) => (name === 'rice.jpg' ? PHOTO : null));

beforeEach(() => { folder = mkdtempSync(join(tmpdir(), 'backup-')); open = []; });
afterEach(async () => { for (const { close } of open) await close(); rmSync(folder, { recursive: true, force: true }); });

test('a backup brings everything back on another phone, which keeps its own license', async () => {
  const old = await shop('old.db');
  const first = await sell(old);
  await backUp(old);
  const count = async (db: Database) => Object.fromEntries(await Promise.all(
    (await db.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name"))
      .filter(({ name }) => !['app_settings', 'audit_log', 'trial_period', 'active_license'].includes(name))
      .map(async ({ name }) => [name, (await db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM "${name}"`))!.n])));
  const before = await count(old);
  const later = await sell(old); // after the backup

  const phone = await start('new.db');
  await startTrial(phone);
  await phone.run("INSERT INTO app_settings (key, value) VALUES ('cloud_panel_url', 'https://mine.example')");
  const info = await readBackupInfo(phone, file('b.mariapos'), PASSWORD);
  expect(info.shop).toBe('My Shop');
  const photos: [string, number[]][] = [];
  await copyBackup(phone, file('b.mariapos'), PASSWORD, { path: file('fresh.db'), key: KEY }, async (name, data) => { photos.push([name, [...data]]); });
  const restored = await start('fresh.db');
  await adoptBackup(phone, restored, info);

  expect(photos).toEqual([['rice.jpg', [...PHOTO]]]);
  expect(await count(restored)).toEqual(before);
  expect(await restored.all('PRAGMA foreign_key_check')).toEqual([]);
  expect(await restored.all('PRAGMA integrity_check')).toEqual([{ integrity_check: 'ok' }]);
  expect(await login(restored, 'owner', 'secret1')).toMatchObject({ role: 'admin' });
  expect(await getLicenseStatus(restored)).toMatchObject({ kind: 'trial', valid: true });
  expect((await restored.get<{ value: string }>("SELECT value FROM app_settings WHERE key = 'cloud_panel_url'"))?.value).toBe('https://mine.example');
  // It works on, and never repeats a bill number the old phone already used
  const next = await sell(restored);
  expect([first, later]).not.toContain(next);
  expect(next.slice(0, 4)).not.toBe(first.slice(0, 4));
  expect((await restored.get<{ n: number }>('SELECT stock_quantity AS n FROM products'))!.n).toBe(8);
  // The phone's own data was only read
  expect((await phone.get<{ n: number }>('SELECT COUNT(*) AS n FROM products'))!.n).toBe(0);
});

test('damaged, foreign and newer files are refused, and the app keeps working', async () => {
  const db = await shop('old.db');
  await backUp(db);
  const good = readFileSync(file('b.mariapos'));
  const refused = async (message: string, password = PASSWORD) => {
    await expect(copyBackup(db, file('b.mariapos'), password, { path: file('x.db'), key: KEY }, none)).rejects.toThrow(message);
    await sell(db); // nothing is left attached or locked
  };
  writeFileSync(file('b.mariapos'), 'This is a text file, not a backup. '.repeat(200));
  await refused('not a MariaPoS backup');
  writeFileSync(file('b.mariapos'), good);
  await db.alone(async (c) => {
    await c.run('ATTACH DATABASE ? AS x KEY ?', [file('b.mariapos'), PASSWORD]);
    await c.exec('PRAGMA x.user_version = 99; DETACH DATABASE x;');
  });
  await refused('newer version');
  await db.alone(async (c) => {
    await c.run('ATTACH DATABASE ? AS x KEY ?', [file('b.mariapos'), PASSWORD]);
    await c.exec('DROP TABLE x.backup_info; DETACH DATABASE x;');
  });
  await refused('not a MariaPoS backup');
});

test('only an admin can make a backup, with a long enough password', async () => {
  const db = await shop('old.db');
  await expect(backUp(db, { ...admin, role: 'manager' })).rejects.toThrow('Only an admin');
  await expect(backUp(db, admin, 'short')).rejects.toThrow('at least 8');
  await saveSettings(db, admin, { bill_name: 'Renamed' });
  await backUp(db);
  expect((await readBackupInfo(db, file('b.mariapos'), PASSWORD)).shop).toBe('Renamed');
});

test('reminds after a week', () => {
  const now = new Date(2026, 0, 10, 12);
  expect(needsBackup('', now)).toBe(true);
  expect(needsBackup('2026-01-01 12:00:00', now)).toBe(true);
  expect(needsBackup('2026-01-05 12:00:00', now)).toBe(false);
});
