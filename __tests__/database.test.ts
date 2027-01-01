import { BASE_SCHEMA } from '@/db/migrations/001_base';
import { RESTAURANT_SCHEMA } from '@/db/migrations/002_restaurant';
import { LATEST_VERSION, migrate } from '@/db/migrations';
import { getShiftSummary } from '@/services/shifts';
import { createTestDb, UNDO_008 } from './testDb';

const count = async (db: Awaited<ReturnType<typeof createTestDb>>, table: string) =>
  (await db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`))!.n;

test('creates every retail and restaurant table and index', async () => {
  const db = await createTestDb();
  const rows = await db.all<{ type: string; n: number }>(
    "SELECT type, COUNT(*) AS n FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' GROUP BY type",
  );
  expect(Object.fromEntries(rows.map((r) => [r.type, r.n]))).toEqual({ table: 53, index: 90 });
});

test('seeds default rows once and creates no default login', async () => {
  const db = await createTestDb();
  await migrate(db);
  expect(await db.get('PRAGMA user_version')).toEqual({ user_version: LATEST_VERSION });
  expect(await count(db, 'categories')).toBe(0);
  expect(await count(db, 'tax_classes')).toBe(1);
  expect(await count(db, 'bank_accounts')).toBe(1);
  expect(await count(db, 'users')).toBe(0);
});

test('an update removes the old default categories, but not those in use, renamed or made by the shop', async () => {
  const db = await createTestDb();
  await db.run(`INSERT INTO categories (id, name, updated_at) VALUES (1, 'Electronics', '2000-01-01T00:00:00'), (2, 'Food & Beverages', '2000-01-01T00:00:00'),
    (3, 'Toys', '2000-01-01T00:00:00'), (4, 'Clothing', '2026-05-01T00:00:00')`);
  await db.run("INSERT INTO products (name, price, category_id) VALUES ('Rice', 250, 2)");
  await db.run('DROP TABLE cloud_sales');
  await db.run('ALTER TABLE sale_items DROP COLUMN is_parcel');
  await db.write((tx) => tx.exec(UNDO_008));
  await db.run('PRAGMA user_version = 4');
  await migrate(db);
  expect(await db.all('SELECT name FROM categories ORDER BY id')).toEqual([{ name: 'Food & Beverages' }, { name: 'Toys' }, { name: 'Clothing' }]);
});

test('refuses data from a newer app version', async () => {
  const db = await createTestDb();
  await db.run(`PRAGMA user_version = ${LATEST_VERSION + 1}`);
  await expect(migrate(db)).rejects.toThrow('newer version');
});

test('a failed write saves nothing and does not block later writes', async () => {
  const db = await createTestDb();
  const failed = db.write(async (tx) => {
    await tx.run("INSERT INTO categories (name) VALUES ('Lost')");
    throw new Error('stop');
  });
  // Queued while the transaction is open: must not be rolled back with it
  const kept = db.run("INSERT INTO categories (name) VALUES ('Kept')");
  await expect(failed).rejects.toThrow('stop');
  await kept;
  const names = await db.all<{ name: string }>("SELECT name FROM categories WHERE name IN ('Lost', 'Kept')");
  expect(names.map((n) => n.name)).toEqual(['Kept']);
});

test('an update keeps the bills and returns of a phone that has version 2', async () => {
  const db = await createTestDb({ empty: true });
  await db.write(async (tx) => {
    await tx.exec(BASE_SCHEMA);
    await tx.exec(RESTAURANT_SCHEMA);
    await tx.exec(`
      INSERT INTO users (id, username, password, full_name, role) VALUES (1, 'a', 'x', 'A', 'admin');
      INSERT INTO shifts (id, user_id, start_time, start_amount) VALUES (1, 1, '2026-12-29 09:00:00', 100);
      INSERT INTO sales (id, invoice_number, user_id, shift_id, total_amount) VALUES (1, 'X-1', 1, 1, 50);
      INSERT INTO sale_payments (sale_id, payment_method, amount) VALUES (1, 'cash', 50);
      INSERT INTO sales_returns (return_number, original_sale_id, original_invoice_number, user_id, shift_id, total_refund_amount, return_type)
        VALUES ('RTN-1', 1, 'X-1', 1, 1, 20, 'cash');
      PRAGMA user_version = 2;`);
  });
  await migrate(db);
  expect(await db.get('PRAGMA user_version')).toEqual({ user_version: LATEST_VERSION });
  expect(await getShiftSummary(db, 1)).toMatchObject({ sales: 50, returns: 20, cash_refunds: 20, expected_cash: 130 });
});
