import { LATEST_VERSION, migrate } from '@/db/migrations';
import { createTestDb } from './testDb';

const count = async (db: Awaited<ReturnType<typeof createTestDb>>, table: string) =>
  (await db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`))!.n;

test('creates every retail and restaurant table and index', async () => {
  const db = await createTestDb();
  const rows = await db.all<{ type: string; n: number }>(
    "SELECT type, COUNT(*) AS n FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' GROUP BY type",
  );
  expect(Object.fromEntries(rows.map((r) => [r.type, r.n]))).toEqual({ table: 44, index: 83 });
});

test('seeds default rows once and creates no default login', async () => {
  const db = await createTestDb();
  await migrate(db);
  expect(await db.get('PRAGMA user_version')).toEqual({ user_version: LATEST_VERSION });
  expect(await count(db, 'categories')).toBe(6);
  expect(await count(db, 'tax_classes')).toBe(1);
  expect(await count(db, 'bank_accounts')).toBe(1);
  expect(await count(db, 'users')).toBe(0);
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
