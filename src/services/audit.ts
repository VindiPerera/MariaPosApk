import type { Database } from '@/db/database';
import type { SqlDriver } from '@/db/types';
import { billVisible, type SalesLimit } from './salesLimit';

export interface AuditEntry {
  id: number;
  created_at: string;
  username: string | null;
  action: string;
  target_type: string;
  target_id: string;
  details: string;
}

export async function logAction(
  tx: Pick<SqlDriver, 'run'>,
  actor: { id: number | null; username: string },
  action: string,
  target: { type?: string; id?: string | number; details?: string } = {},
): Promise<void> {
  await tx.run(
    'INSERT INTO audit_log (user_id, username, action, target_type, target_id, details) VALUES (?, ?, ?, ?, ?, ?)',
    [actor.id, actor.username, action, target.type ?? '', String(target.id ?? ''), target.details ?? ''],
  );
}

export const getAuditLog = (db: Database, search = '', limit = 200, salesLimit?: SalesLimit | null) =>
  db.all<AuditEntry>(
    `SELECT id, created_at, username, action, target_type, target_id, details FROM audit_log
     WHERE (action LIKE ?1 OR username LIKE ?1 OR details LIKE ?1) ${salesLimit ? `
       AND NOT (target_type = 'sale' AND EXISTS (SELECT 1 FROM sales WHERE invoice_number = target_id AND NOT (${billVisible(salesLimit, 'sales')})))` : ''}
     ORDER BY id DESC LIMIT ?2`,
    [`%${search.trim()}%`, limit],
  );
