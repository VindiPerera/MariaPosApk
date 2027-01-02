import type { Database } from '../database';
import type { SqlDriver } from '../types';
import { BASE_SCHEMA } from './001_base';
import { RESTAURANT_SCHEMA } from './002_restaurant';
import { RETURNS_SCHEMA } from './003_returns';
import { CUSTOMERS_SCHEMA } from './004_customers';
import { CLOUD_SALES_SCHEMA } from './006_cloud_sales';
import { PARCEL_LINES_SCHEMA } from './007_parcel_lines';
import { NEGOMBO_SCHEMA } from './008_negombo';
import { HELD_ORDERS_SCHEMA } from './009_held_orders';
import { removeOldCategories, seedDefaults } from './seed';

type Migration = (tx: SqlDriver) => Promise<void>;

/** Position in this list = database version. Only ever add to the end. */
const MIGRATIONS: Migration[] = [
  async (tx) => {
    await tx.exec(BASE_SCHEMA);
    await seedDefaults(tx);
  },
  (tx) => tx.exec(RESTAURANT_SCHEMA),
  (tx) => tx.exec(RETURNS_SCHEMA),
  (tx) => tx.exec(CUSTOMERS_SCHEMA),
  removeOldCategories,
  (tx) => tx.exec(CLOUD_SALES_SCHEMA),
  (tx) => tx.exec(PARCEL_LINES_SCHEMA),
  (tx) => tx.exec(NEGOMBO_SCHEMA),
  (tx) => tx.exec(HELD_ORDERS_SCHEMA),
];

export const LATEST_VERSION = MIGRATIONS.length;

export async function migrate(db: Database): Promise<void> {
  const row = await db.get<{ user_version: number }>('PRAGMA user_version');
  const current = row?.user_version ?? 0;
  if (current > LATEST_VERSION) {
    throw new Error('This data was saved by a newer version of the app. Please update the app.');
  }
  for (let version = current; version < LATEST_VERSION; version += 1) {
    await db.write(async (tx) => {
      await MIGRATIONS[version](tx);
      await tx.exec(`PRAGMA user_version = ${version + 1}`);
    });
  }
}
