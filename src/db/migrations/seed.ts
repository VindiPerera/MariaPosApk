import { randomUUID } from 'expo-crypto';
import type { SqlDriver } from '../types';
import { randomInvoicePrefix } from '@/services/invoicePrefix';

/** Same built-in Cash in Hand account on every device, so sync never creates a second one. */
const CASH_ACCOUNT_UUID = '00000000-0000-4000-8000-00000000c001';
/** Old date, so a default row never overrides an edited one during sync. */
const SEED_TIME = '2000-01-01T00:00:00';

const CATEGORIES = [
  ['Electronics', 'Electronic devices and accessories'],
  ['Food & Beverages', 'Food items and drinks'],
  ['Clothing', 'Apparel and fashion items'],
  ['Home & Garden', 'Home and garden products'],
  ['Health & Beauty', 'Health and beauty products'],
  ['Stationery', 'Office and school supplies'],
];

/** The desktop's default rows, except admin/admin123: here the owner creates the first login. */
export async function seedDefaults(tx: SqlDriver): Promise<void> {
  for (const [name, description] of CATEGORIES) {
    await tx.run('INSERT INTO categories (name, description, uuid, updated_at) VALUES (?, ?, ?, ?)', [
      name, description, randomUUID(), SEED_TIME,
    ]);
  }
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
