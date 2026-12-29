import type { SqlDriver } from '@/db/types';
import { utcNow } from './time';

/**
 * Makes tables 1..count available and hides the rest. A table with an open order is never
 * hidden, so lowering the number cannot lose an order that is still being served.
 */
export async function syncRestaurantTables(tx: SqlDriver, count: number): Promise<void> {
  const now = utcNow();
  for (let number = 1; number <= count; number += 1) {
    await tx.run(
      `INSERT INTO restaurant_tables (table_number, status, is_active, updated_at) VALUES (?, 'free', 1, ?)
       ON CONFLICT (table_number) DO UPDATE SET is_active = 1, updated_at = excluded.updated_at WHERE is_active = 0`,
      [number, now],
    );
  }
  await tx.run(
    `UPDATE restaurant_tables SET is_active = 0, updated_at = ?
     WHERE table_number > ? AND is_active = 1 AND id NOT IN (SELECT table_id FROM table_orders WHERE status = 'open')`,
    [now, count],
  );
}
