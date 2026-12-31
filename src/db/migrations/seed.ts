import { randomUUID } from 'expo-crypto';
import type { SqlDriver } from '../types';
import { randomInvoicePrefix } from '@/services/invoicePrefix';

/** Same built-in Cash in Hand account on every device, so sync never creates a second one. */
const CASH_ACCOUNT_UUID = '00000000-0000-4000-8000-00000000c001';
/** Old date, so a default row never overrides an edited one during sync. */
const SEED_TIME = '2000-01-01T00:00:00';

/** Earlier versions started every shop with these. */
const OLD_CATEGORIES = ['Electronics', 'Food & Beverages', 'Clothing', 'Home & Garden', 'Health & Beauty', 'Stationery'];

/** The desktop's default rows, except admin/admin123 and the categories: here the owner makes their own. */
export async function seedDefaults(tx: SqlDriver): Promise<void> {
  await tx.run(
    `INSERT INTO tax_classes (name, rate, split_mode, is_default, uuid, updated_at)
     VALUES ('No Tax', 0, 'none', 1, ?, ?)`,
    [randomUUID(), SEED_TIME],
  );
  await tx.run(
    `INSERT INTO bank_accounts (uuid, account_type, name, opening_balance, is_active, is_system, updated_at, deleted)
     VALUES (?, 'cash', 'Cash in Hand', 0, 1, 1, ?, 0)`,
    [CASH_ACCOUNT_UUID, SEED_TIME],
  );
  await tx.run("INSERT INTO app_settings (key, value) VALUES ('invoice_prefix', ?)", [randomInvoicePrefix()]);
}

/** Removes the old default categories. Those that were renamed, or that any product uses, stay. */
export async function removeOldCategories(tx: SqlDriver): Promise<void> {
  await tx.run(
    `DELETE FROM categories WHERE updated_at = ? AND name IN (${OLD_CATEGORIES.map(() => '?').join(', ')})
       AND NOT EXISTS (SELECT 1 FROM products p WHERE p.category_id = categories.id)`,
    [SEED_TIME, ...OLD_CATEGORIES],
  );
}
