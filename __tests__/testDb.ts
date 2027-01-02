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

/** Undoes the migrations from 008 on, for a test that pretends to have an older database. */
export const UNDO_008 = `
DROP TABLE held_orders;
DROP TABLE sms_pending;
DROP TABLE sms_log;
ALTER TABLE products DROP COLUMN kot_enabled;
ALTER TABLE kot_tickets DROP COLUMN order_type;
ALTER TABLE kot_tickets DROP COLUMN section;
ALTER TABLE stock_receipts DROP COLUMN location;
DROP TABLE warehouse_stock;
DROP TABLE warehouse_history;
DROP TABLE stock_transfer_items;
DROP TABLE stock_transfers;
DROP TABLE payroll_items;
DROP TABLE payroll_runs;
DROP TABLE attendance_records;
DROP TABLE employees;
ALTER TABLE sales DROP COLUMN packing_charge_amount;
ALTER TABLE sales DROP COLUMN others_charge_amount;
ALTER TABLE sales DROP COLUMN extras_cash_amount;
ALTER TABLE users DROP COLUMN hidden_pages;
ALTER TABLE users DROP COLUMN sales_view_mode;
ALTER TABLE users DROP COLUMN sales_view_limit;
ALTER TABLE products DROP COLUMN manufactured_date;
ALTER TABLE products DROP COLUMN store_only;
`;
