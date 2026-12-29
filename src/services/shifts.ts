import { randomUUID } from 'expo-crypto';
import type { Database } from '@/db/database';
import type { SqlDriver } from '@/db/types';
import { logAction } from './audit';
import type { Actor } from './permissions';
import { utcNow } from './time';

export interface Shift { id: number; start_time: string; start_amount: number }

export const getOpenShift = (db: Pick<SqlDriver, 'get'>, userId: number) =>
  db.get<Shift>(
    "SELECT id, start_time, start_amount FROM shifts WHERE user_id = ? AND status = 'open' AND deleted = 0 ORDER BY id DESC LIMIT 1",
    [userId],
  );

/** Every sale and kitchen ticket belongs to the shift of the person who made it. */
export async function requireShift(db: Pick<SqlDriver, 'get'>, userId: number): Promise<Shift> {
  const shift = await getOpenShift(db, userId);
  if (!shift) throw new Error('Start your shift first.');
  return shift;
}

export async function startShift(db: Database, actor: Actor, startAmount: number): Promise<void> {
  if (!(startAmount >= 0)) throw new Error('Enter the cash in the drawer.');
  await db.write(async (tx) => {
    if (await getOpenShift(tx, actor.id)) throw new Error('Your shift is already open.');
    const { lastInsertRowId } = await tx.run(
      `INSERT INTO shifts (user_id, start_time, start_amount, status, uuid, updated_at)
       VALUES (?, datetime('now', 'localtime'), ?, 'open', ?, ?)`,
      [actor.id, startAmount, randomUUID(), utcNow()],
    );
    await logAction(tx, actor, 'SHIFT_START', { type: 'shift', id: lastInsertRowId, details: `Cash ${startAmount}` });
  });
}
