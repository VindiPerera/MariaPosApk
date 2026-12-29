import { randomUUID } from 'expo-crypto';
import type { Database } from '@/db/database';
import type { SqlDriver } from '@/db/types';
import { utcNow } from './time';

export interface Customer { id: number; name: string; phone: string | null }
export const WALK_IN = 'Walk-in Customer';

export function searchCustomers(db: Database, search: string, limit = 8): Promise<Customer[]> {
  const like = `%${search.trim().replace(/[\\%_]/g, '\\$&')}%`;
  return db.all<Customer>(
    `SELECT id, name, phone FROM customers WHERE deleted = 0 AND (name LIKE ?1 ESCAPE '\\' OR phone LIKE ?1 ESCAPE '\\')
     ORDER BY name COLLATE NOCASE LIMIT ?2`, [like, limit],
  );
}

/** The saved customer with this name and phone, or a new one. */
export async function findOrAddCustomer(tx: SqlDriver, name: string, phone: string): Promise<number> {
  const found = await tx.get<{ id: number }>(
    "SELECT id FROM customers WHERE name = ? COLLATE NOCASE AND COALESCE(phone, '') = ? AND deleted = 0", [name, phone],
  );
  if (found) return found.id;
  const { lastInsertRowId } = await tx.run(
    'INSERT INTO customers (name, phone, uuid, updated_at) VALUES (?, ?, ?, ?)', [name, phone, randomUUID(), utcNow()],
  );
  return lastInsertRowId;
}
