import { DatabaseSync } from 'node:sqlite';
import { Database } from '@/db/database';
import { migrate } from '@/db/migrations';
import type { SqlDriver, SqlValue } from '@/db/types';

/** Like createTestDb, but in a file. Node's SQLite has no encryption, so sqlcipher_export is imitated and keys are ignored. */
export async function openFileDb(path: string, _key: string): Promise<{ db: Database; close: () => Promise<void> }> {
  const sqlite = new DatabaseSync(path);
  sqlite.exec('PRAGMA foreign_keys = ON');
  const copyAll = (to: string, from: string) => {
    sqlite.exec('PRAGMA foreign_keys = OFF');
    const items = sqlite.prepare(`SELECT type, name, sql FROM ${from}.sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%'`).all() as { type: string; name: string; sql: string }[];
    for (const wanted of ['table', 'index', 'trigger', 'view']) {
      for (const { type, name, sql } of items) {
        if (type !== wanted) continue;
        sqlite.exec(sql.replace(/^CREATE (UNIQUE )?(TABLE|INDEX|TRIGGER|VIEW) (IF NOT EXISTS )?/i, (all) => `${all}${to}.`));
        if (type === 'table') sqlite.exec(`INSERT INTO ${to}."${name}" SELECT * FROM ${from}."${name}"`);
      }
    }
    sqlite.exec('PRAGMA foreign_keys = ON');
  };
  const driver: SqlDriver = {
    exec: async (sql) => sqlite.exec(sql),
    run: async (sql, params = []) => {
      const result = sqlite.prepare(sql).run(...params);
      return { lastInsertRowId: Number(result.lastInsertRowid), changes: Number(result.changes) };
    },
    get: async <T>(sql: string, params: SqlValue[] = []) => {
      const copy = /sqlcipher_export\('(\w+)'(?:, '(\w+)')?\)/.exec(sql);
      if (copy) { copyAll(copy[1], copy[2] ?? 'main'); return null; }
      return (sqlite.prepare(sql).get(...params) as T | undefined) ?? null;
    },
    all: async <T>(sql: string, params: SqlValue[] = []) => sqlite.prepare(sql).all(...params) as T[],
  };
  const db = new Database(driver);
  await migrate(db);
  return { db, close: async () => sqlite.close() };
}
