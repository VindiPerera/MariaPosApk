import { DatabaseSync } from 'node:sqlite';
import { Database } from '@/db/database';
import { migrate } from '@/db/migrations';
import type { SqlDriver } from '@/db/types';

/** The app's real SQL on Node's built-in SQLite, in memory. */
export async function createTestDb({ empty = false } = {}): Promise<Database> {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys = ON');
  const driver: SqlDriver = {
    exec: async (sql) => sqlite.exec(sql),
    run: async (sql, params = []) => {
      const result = sqlite.prepare(sql).run(...params);
      return { lastInsertRowId: Number(result.lastInsertRowid), changes: Number(result.changes) };
    },
    get: async <T>(sql: string, params: (string | number | null)[] = []) =>
      (sqlite.prepare(sql).get(...params) as T | undefined) ?? null,
    all: async <T>(sql: string, params: (string | number | null)[] = []) =>
      sqlite.prepare(sql).all(...params) as T[],
  };
  const db = new Database(driver);
  if (!empty) await migrate(db);
  return db;
}
