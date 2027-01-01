import { randomUUID } from 'expo-crypto';
import type { Database } from '@/db/database';
import type { SqlDriver } from '@/db/types';
import { logAction } from './audit';
import { entryTime, insertEntry, requireAccount, requireBank } from './bank';
import type { Actor } from './permissions';
import { isDay, toMoney } from './settlement';
import { visible, type SalesLimit } from './salesLimit';
import { localNow, utcNow } from './time';
import { uuid5 } from './uuid5';

export type ChequeDirection = 'received' | 'issued';
export type ChequeStatus = 'pending' | 'cleared' | 'bounced' | 'cancelled';
export const CHEQUE_STATUS: Record<ChequeStatus, string> = { pending: 'Waiting', cleared: 'Passed', bounced: 'Returned', cancelled: 'Cancelled' };
const SOURCES = {
  sale: 'Taken for a bill', credit_payment: 'Customer credit payment', supplier_payment: 'Paid for a delivery',
  supplier_credit_payment: 'Paid to a supplier', manual: 'Typed by hand',
};
export const chequeSource = (type: string) => SOURCES[type as keyof typeof SOURCES] ?? type;

/** Fixed, so every phone and the desktop give the same cheque the same id. */
const NAMESPACE = 'a7c6e1d2-5b4f-4c3a-9e8d-7f6a5b4c3d2e';
export const chequeUuid = (type: string, sourceUuid: string) => uuid5(NAMESPACE, `${type}:${sourceUuid}`);
const eventUuid = (cheque: string, key: string) => uuid5(NAMESPACE, `event:${cheque}:${key}`);

export interface Cheque {
  id: number; uuid: string; direction: ChequeDirection; source_type: string; source_uuid: string | null; party: string; cheque_no: string;
  bank_name: string; cheque_date: string; amount: number; status: ChequeStatus; account_name: string; entry_uuid: string | null;
  settled_date: string | null; notes: string;
}
const chequeSql = (limit?: SalesLimit | null) => `
  SELECT c.id, c.uuid, c.direction, c.source_type, c.source_uuid, COALESCE(c.party, '') AS party, COALESCE(c.cheque_no, '') AS cheque_no,
    COALESCE(c.bank_name, '') AS bank_name, COALESCE(c.cheque_date, '') AS cheque_date, c.amount, c.status, COALESCE(a.name, '') AS account_name,
    c.entry_uuid, c.settled_date, COALESCE(c.notes, '') AS notes
  FROM ${visible(limit).cheques} c LEFT JOIN bank_accounts a ON a.id = c.account_id WHERE c.deleted = 0`;

async function logEvent(tx: SqlDriver, cheque: { uuid: string; amount: number }, event: {
  action: string; status: string; note?: string; account?: string; user?: string; at?: string; uuid?: string;
}) {
  await tx.run(
    `INSERT OR IGNORE INTO bank_cheque_events (uuid, cheque_uuid, action, status_after, amount, account_name, user_name, note, event_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [event.uuid ?? randomUUID(), cheque.uuid, event.action, event.status, cheque.amount, event.account ?? '', event.user ?? '', event.note ?? '', event.at ?? localNow(), utcNow()],
  );
}

const part = (text: string, label: string) => new RegExp(`${label}\\s*:\\s*([^|]*)`, 'i').exec(text)?.[1].trim() ?? '';

/**
 * Adds every cheque that was taken or written elsewhere in the app and is not in the list yet, and
 * follows cheques that were marked as passed on the supplier page. Safe to run often.
 */
export async function refreshCheques(db: Database): Promise<void> {
  await db.write(async (tx) => {
    const found = await tx.all<{
      type: string; uuid: string; amount: number; party: string; details: string; notes: string; day: string; at: string; status: ChequeStatus;
    }>(
      `SELECT * FROM (
         SELECT 'sale' AS type, p.uuid, p.amount, COALESCE(s.customer_name, '') AS party, COALESCE(s.payment_notes, '') AS details,
           'Invoice ' || s.invoice_number AS notes, date(s.sale_date) AS day, s.sale_date AS at, 'pending' AS status
         FROM sale_payments p JOIN sales s ON s.id = p.sale_id WHERE p.payment_method = 'cheque' AND s.deleted = 0
         UNION ALL
         SELECT 'credit_payment', p.uuid, p.amount, COALESCE(b.customer_name, ''), COALESCE(p.notes, ''), COALESCE(p.notes, ''), date(p.payment_date), p.payment_date, 'pending'
         FROM credit_payments p JOIN credit_bills b ON b.id = p.credit_bill_id WHERE p.payment_method = 'cheque'
         UNION ALL
         SELECT 'supplier_payment', p.uuid, p.amount, COALESCE(s.name, ''), COALESCE(p.notes, ''), COALESCE(p.notes, ''),
           COALESCE(NULLIF(p.cheque_passing_date, ''), date(p.payment_date)), p.payment_date, p.status
         FROM supplier_payments p LEFT JOIN suppliers s ON s.id = p.supplier_id WHERE p.payment_method = 'cheque' AND p.deleted = 0
         UNION ALL
         SELECT 'supplier_credit_payment', p.uuid, p.amount, COALESCE(s.name, ''), COALESCE(p.notes, ''), COALESCE(p.notes, ''), date(p.payment_date), p.payment_date, 'pending'
         FROM supplier_credit_payments p JOIN supplier_credit_bills b ON b.id = p.credit_bill_id LEFT JOIN suppliers s ON s.id = b.supplier_id
         WHERE p.payment_method = 'cheque' AND p.deleted = 0) x
       WHERE x.amount > 0 AND x.uuid IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM bank_cheques c WHERE c.source_uuid = x.uuid AND c.source_type = x.type)`,
    );
    for (const f of found) {
      const cheque = { uuid: chequeUuid(f.type, f.uuid), amount: toMoney(f.amount) };
      const day = part(f.details, 'Cheque date') || part(f.details, 'Date');
      const { changes } = await tx.run(
        `INSERT OR IGNORE INTO bank_cheques (uuid, direction, source_type, source_uuid, party, cheque_no, bank_name, cheque_date, amount, status, notes, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [cheque.uuid, f.type === 'sale' || f.type === 'credit_payment' ? 'received' : 'issued', f.type, f.uuid, f.party, part(f.details, 'Cheque No'),
          part(f.details, 'Bank'), isDay(day) ? day : f.day, cheque.amount, f.status, f.notes, utcNow()],
      );
      if (!changes) continue;
      await logEvent(tx, cheque, { action: 'registered', status: 'pending', note: chequeSource(f.type), at: f.at, uuid: eventUuid(cheque.uuid, 'registered') });
      if (f.status !== 'pending') {
        await logEvent(tx, cheque, { action: 'marked_in_suppliers', status: f.status, note: 'Marked on the supplier page', uuid: eventUuid(cheque.uuid, `suppliers-${f.status}`) });
      }
    }
    const marked = await tx.all<{ id: number; uuid: string; amount: number; status: string }>(
      `SELECT c.id, c.uuid, c.amount, p.status FROM bank_cheques c JOIN supplier_payments p ON p.uuid = c.source_uuid
       WHERE c.source_type = 'supplier_payment' AND c.status = 'pending' AND c.deleted = 0 AND p.status != 'pending'`,
    );
    for (const c of marked) {
      await tx.run('UPDATE bank_cheques SET status = ?, settled_date = ?, updated_at = ? WHERE id = ?', [c.status, localNow().slice(0, 10), utcNow(), c.id]);
      await logEvent(tx, c, { action: 'marked_in_suppliers', status: c.status, note: 'Marked on the supplier page. No bank entry was made.' });
    }
  });
}

export const listCheques = (db: Database, filter: { direction: ChequeDirection; status: 'pending' | 'done'; search: string }, limit = 50, salesLimit?: SalesLimit | null) =>
  db.all<Cheque>(
    `${chequeSql(salesLimit)} AND c.direction = ?1 AND (c.status = 'pending') = ?2
       AND (c.party LIKE ?3 ESCAPE '\\' OR c.cheque_no LIKE ?3 ESCAPE '\\' OR c.bank_name LIKE ?3 ESCAPE '\\' OR c.notes LIKE ?3 ESCAPE '\\')
     ORDER BY CASE WHEN ?2 THEN c.cheque_date END, c.cheque_date DESC, c.id DESC LIMIT ?4`,
    [filter.direction, filter.status === 'pending' ? 1 : 0, `%${filter.search.trim().replace(/[\\%_]/g, '\\$&')}%`, limit],
  );
export const getCheque = (db: Pick<SqlDriver, 'get'>, id: number) => db.get<Cheque>(`${chequeSql()} AND c.id = ?`, [id]);

export interface ChequeTotals { direction: ChequeDirection; count: number; total: number; due: number }
/** Cheques that have not passed yet. `due` counts those whose date has come. */
export const getChequeTotals = (db: Database, limit?: SalesLimit | null) =>
  db.all<ChequeTotals>(
    `SELECT direction, COUNT(*) AS count, SUM(amount) AS total, SUM(cheque_date <= date('now', 'localtime')) AS due
     FROM ${visible(limit).cheques} WHERE deleted = 0 AND status = 'pending' GROUP BY direction`,
  );

export interface ChequeEvent { id: number; action: string; status_after: string; account_name: string; user_name: string; note: string; event_at: string }
export const listChequeEvents = (db: Database, uuid: string) =>
  db.all<ChequeEvent>(
    `SELECT id, action, status_after, account_name, user_name, note, event_at FROM bank_cheque_events
     WHERE cheque_uuid = ? AND deleted = 0 ORDER BY event_at DESC, id DESC`, [uuid],
  );

export interface ChequeInput { direction: ChequeDirection; party: string; cheque_no: string; bank_name: string; cheque_date: string; amount: number; notes: string }

/** Adds a cheque by hand, or corrects one that has not passed. The amount of a cheque from a bill or payment stays. */
export async function saveCheque(db: Database, actor: Actor, input: ChequeInput, id?: number): Promise<void> {
  requireBank(actor);
  if (!isDay(input.cheque_date)) throw new Error('Enter the cheque date as YYYY-MM-DD.');
  if (!(input.amount > 0)) throw new Error('Enter an amount greater than 0.');
  if (!id && !input.cheque_no.trim()) throw new Error('Enter the cheque number.');
  const values = [input.party.trim(), input.cheque_no.trim(), input.bank_name.trim(), input.cheque_date, input.notes.trim(), utcNow()];
  await db.write(async (tx) => {
    if (id) {
      const old = await requireStatus(tx, id, true);
      const amount = old.source_type === 'manual' ? toMoney(input.amount) : old.amount;
      await tx.run('UPDATE bank_cheques SET party = ?, cheque_no = ?, bank_name = ?, cheque_date = ?, notes = ?, updated_at = ?, amount = ? WHERE id = ?', [...values, amount, id]);
      await logEvent(tx, { uuid: old.uuid, amount }, { action: 'edited', status: 'pending', user: actor.username });
    } else {
      const cheque = { uuid: randomUUID(), amount: toMoney(input.amount) };
      await tx.run(
        "INSERT INTO bank_cheques (party, cheque_no, bank_name, cheque_date, notes, updated_at, amount, uuid, direction, source_type) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'manual')",
        [...values, cheque.amount, cheque.uuid, input.direction],
      );
      await logEvent(tx, cheque, { action: 'registered', status: 'pending', user: actor.username, note: 'Typed by hand' });
    }
    await logAction(tx, actor, id ? 'CHEQUE_EDIT' : 'CHEQUE_ADD', { type: 'cheque', id, details: `${input.cheque_no} ${input.amount}` });
  });
}

async function requireStatus(tx: SqlDriver, id: number, pending: boolean): Promise<Cheque> {
  const cheque = await getCheque(tx, id);
  if (!cheque) throw new Error('This cheque no longer exists.');
  if ((cheque.status === 'pending') !== pending) throw new Error(pending ? 'This cheque is already finished. Undo it first.' : 'This cheque is still waiting.');
  return cheque;
}

async function setStatus(tx: SqlDriver, actor: Actor, cheque: Cheque, status: ChequeStatus, change: {
  accountId?: number; account?: string; entry?: string; day?: string; notes?: string; action?: string; note?: string;
}) {
  await tx.run('UPDATE bank_cheques SET status = ?, account_id = ?, entry_uuid = ?, settled_date = ?, notes = ?, updated_at = ? WHERE id = ?', [
    status, change.accountId ?? null, change.entry ?? null, change.day ?? null, change.notes ?? cheque.notes, utcNow(), cheque.id,
  ]);
  // The supplier page shows the same cheque
  if (cheque.source_type === 'supplier_payment') {
    await tx.run('UPDATE supplier_payments SET status = ?, cleared_at = ?, updated_at = ? WHERE uuid = ? AND deleted = 0', [
      status, status === 'cleared' ? localNow() : null, utcNow(), cheque.source_uuid,
    ]);
  }
  await logEvent(tx, cheque, { action: change.action ?? status, status, account: change.account, user: actor.username, note: change.note });
  await logAction(tx, actor, `CHEQUE_${(change.action ?? status).toUpperCase()}`, { type: 'cheque', id: cheque.id, details: `${cheque.party} ${cheque.amount}` });
}

/** The cheque passed: money goes into the account (received) or out of it (issued). */
export async function passCheque(db: Database, actor: Actor, id: number, accountId: number, day: string): Promise<void> {
  requireBank(actor);
  const at = entryTime(day);
  await db.write(async (tx) => {
    const cheque = await requireStatus(tx, id, true);
    const account = await requireAccount(tx, accountId);
    const received = cheque.direction === 'received';
    const entry = await insertEntry(tx, {
      accountId, type: received ? 'cheque_deposit' : 'cheque_issued', amount: cheque.amount, at, reference: cheque.cheque_no,
      description: `Cheque ${received ? 'from' : 'to'} ${cheque.party || (received ? 'customer' : 'supplier')}${cheque.bank_name ? ` (${cheque.bank_name})` : ''}`,
      source: 'cheque', sourceRef: cheque.uuid, userId: actor.id,
    });
    await setStatus(tx, actor, cheque, 'cleared', { accountId, account: account.name, entry, day, note: received ? 'Deposited' : 'Paid out' });
  });
}

/** A received cheque came back unpaid, or an issued one was stopped. No money moves. */
export async function returnCheque(db: Database, actor: Actor, id: number, reason: string): Promise<void> {
  requireBank(actor);
  if (!reason.trim()) throw new Error('Enter the reason.');
  await db.write(async (tx) => {
    const cheque = await requireStatus(tx, id, true);
    await setStatus(tx, actor, cheque, cheque.direction === 'received' ? 'bounced' : 'cancelled', {
      day: localNow().slice(0, 10), notes: [cheque.notes, reason.trim()].filter(Boolean).join(' | '), note: reason.trim(),
    });
  });
}

/** Back to waiting. The bank entry it made is removed. */
export async function undoCheque(db: Database, actor: Actor, id: number): Promise<void> {
  requireBank(actor);
  await db.write(async (tx) => {
    const cheque = await requireStatus(tx, id, false);
    if (cheque.entry_uuid) await tx.run('UPDATE bank_entries SET deleted = 1, updated_at = ? WHERE uuid = ? AND deleted = 0', [utcNow(), cheque.entry_uuid]);
    await setStatus(tx, actor, cheque, 'pending', { action: 'undone', account: cheque.account_name, note: `Was: ${CHEQUE_STATUS[cheque.status]}` });
  });
}

export async function deleteCheque(db: Database, actor: Actor, id: number): Promise<void> {
  requireBank(actor);
  await db.write(async (tx) => {
    const cheque = await requireStatus(tx, id, true);
    if (cheque.source_type !== 'manual') throw new Error('This cheque belongs to a bill or payment, so it cannot be deleted.');
    await tx.run('UPDATE bank_cheques SET deleted = 1, updated_at = ? WHERE id = ?', [utcNow(), id]);
    await logEvent(tx, cheque, { action: 'deleted', status: 'deleted', user: actor.username });
    await logAction(tx, actor, 'CHEQUE_DELETE', { type: 'cheque', id, details: `${cheque.cheque_no} ${cheque.amount}` });
  });
}
