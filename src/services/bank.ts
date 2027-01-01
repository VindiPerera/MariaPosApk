import { randomUUID } from 'expo-crypto';
import type { Database } from '@/db/database';
import type { SqlDriver } from '@/db/types';
import { logAction } from './audit';
import { can, type Actor } from './permissions';
import { isDay, toMoney } from './settlement';
import { addTillEntryIn, requireShift } from './shifts';
import { visible, type SalesLimit } from './salesLimit';
import { localNow, utcNow } from './time';

/** Same keys as the desktop and the cloud. The app only records what happened; it never talks to a bank. */
export const ENTRY_TYPES = {
  deposit: { label: 'Deposit', direction: 'credit' },
  withdrawal: { label: 'Withdrawal', direction: 'debit' },
  interest: { label: 'Interest', direction: 'credit' },
  bank_charge: { label: 'Bank charge', direction: 'debit' },
  cheque_deposit: { label: 'Cheque deposit', direction: 'credit' },
  cheque_issued: { label: 'Cheque issued', direction: 'debit' },
  transfer_in: { label: 'Transfer in', direction: 'credit' },
  transfer_out: { label: 'Transfer out', direction: 'debit' },
  till_deposit: { label: 'From till', direction: 'credit' },
  till_withdrawal: { label: 'To till', direction: 'debit' },
  card_sale: { label: 'Card sale', direction: 'credit' },
  transfer_sale: { label: 'Bank transfer sale', direction: 'credit' },
} as const;
export type EntryType = keyof typeof ENTRY_TYPES;
export const MANUAL_TYPES = ['deposit', 'withdrawal', 'interest', 'bank_charge'] as const;
export type ManualType = (typeof MANUAL_TYPES)[number];

export const requireBank = (actor: Actor) => { if (!can(actor, 'can_manage_bank')) throw new Error('You are not allowed to manage bank and cash.'); };

export interface AccountInput {
  account_type: 'bank' | 'cash'; name: string; bank_name: string; branch: string; account_number: string; holder_name: string;
  opening_balance: number; notes: string; is_active: boolean;
}
export interface Account extends Omit<AccountInput, 'is_active'> { id: number; uuid: string; is_active: number; is_system: number; balance: number }

/** With a sales limit the balance leaves hidden bills out. It is only for showing: checks use the real one. */
const accountSql = (limit?: SalesLimit | null) => `
  SELECT a.id, a.uuid, a.account_type, a.name, COALESCE(a.bank_name, '') AS bank_name, COALESCE(a.branch, '') AS branch,
    COALESCE(a.account_number, '') AS account_number, COALESCE(a.holder_name, '') AS holder_name, COALESCE(a.opening_balance, 0) AS opening_balance,
    COALESCE(a.notes, '') AS notes, a.is_active, a.is_system,
    ROUND(COALESCE(a.opening_balance, 0) + COALESCE((SELECT SUM(CASE WHEN direction = 'credit' THEN amount ELSE -amount END)
      FROM ${visible(limit).entries} WHERE account_id = a.id AND deleted = 0), 0), 2) AS balance
  FROM bank_accounts a WHERE a.deleted = 0`;

export const listAccounts = (db: Database, onlyActive = false, limit?: SalesLimit | null) =>
  db.all<Account>(`${accountSql(limit)} ${onlyActive ? 'AND a.is_active = 1' : ''} ORDER BY a.is_system DESC, a.is_active DESC, a.name COLLATE NOCASE`);
export const getAccount = (db: Pick<SqlDriver, 'get'>, id: number, limit?: SalesLimit | null) => db.get<Account>(`${accountSql(limit)} AND a.id = ?`, [id]);

export async function saveAccount(db: Database, actor: Actor, input: AccountInput, id?: number): Promise<void> {
  requireBank(actor);
  const name = input.name.trim();
  if (!name) throw new Error('Enter the account name.');
  if (!Number.isFinite(input.opening_balance)) throw new Error('Enter a valid opening balance.');
  await db.write(async (tx) => {
    if (await tx.get('SELECT 1 AS found FROM bank_accounts WHERE name = ? COLLATE NOCASE AND deleted = 0 AND id != ?', [name, id ?? 0])) {
      throw new Error('An account with this name already exists.');
    }
    const old = id ? await getAccount(tx, id) : null;
    if (id && !old) throw new Error('This account no longer exists.');
    if (old?.is_system && !input.is_active) throw new Error('This account cannot be turned off.');
    const values = [input.account_type, name, input.bank_name.trim(), input.branch.trim(), input.account_number.trim(), input.holder_name.trim(),
      toMoney(input.opening_balance), input.notes.trim(), input.is_active ? 1 : 0, utcNow()];
    if (id) {
      await tx.run(
        `UPDATE bank_accounts SET account_type = ?, name = ?, bank_name = ?, branch = ?, account_number = ?, holder_name = ?, opening_balance = ?,
           notes = ?, is_active = ?, updated_at = ? WHERE id = ?`, [...values, id],
      );
    } else {
      await tx.run(
        `INSERT INTO bank_accounts (account_type, name, bank_name, branch, account_number, holder_name, opening_balance, notes, is_active, updated_at, uuid)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, [...values, randomUUID()],
      );
    }
    await logAction(tx, actor, id ? 'BANK_ACCOUNT_EDIT' : 'BANK_ACCOUNT_ADD', { type: 'bank_account', id, details: name });
  });
}

export async function deleteAccount(db: Database, actor: Actor, id: number): Promise<void> {
  requireBank(actor);
  await db.write(async (tx) => {
    const account = await getAccount(tx, id);
    if (!account) throw new Error('This account no longer exists.');
    if (account.is_system) throw new Error('This account cannot be deleted.');
    if (await tx.get('SELECT 1 AS found FROM bank_entries WHERE account_id = ? AND deleted = 0 LIMIT 1', [id])) {
      throw new Error('This account has entries. Turn it off instead, so its history is kept.');
    }
    await tx.run('UPDATE bank_accounts SET deleted = 1, updated_at = ? WHERE id = ?', [utcNow(), id]);
    await logAction(tx, actor, 'BANK_ACCOUNT_DELETE', { type: 'bank_account', id, details: account.name });
  });
}

interface NewEntry {
  accountId: number; type: EntryType; amount: number; at?: string; reference?: string; description?: string;
  source?: 'manual' | 'transfer' | 'till' | 'sale' | 'cheque'; sourceRef?: string; transfer?: string; userId: number;
}
/** Writes one line in an account. Returns its uuid. */
export async function insertEntry(tx: SqlDriver, e: NewEntry): Promise<string> {
  const uuid = randomUUID();
  await tx.run(
    `INSERT INTO bank_entries (account_id, entry_date, entry_type, direction, amount, reference, description, source, source_ref, transfer_uuid, user_id, uuid, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [e.accountId, e.at ?? localNow(), e.type, ENTRY_TYPES[e.type].direction, toMoney(e.amount), e.reference?.trim() ?? '', e.description?.trim() ?? '',
      e.source ?? 'manual', e.sourceRef ?? '', e.transfer ?? null, e.userId, uuid, utcNow()],
  );
  return uuid;
}

/** The chosen day with a time, so today's entries stay in the order they were made. */
export function entryTime(day: string): string {
  const now = localNow();
  if (!isDay(day)) throw new Error('Enter the date as YYYY-MM-DD.');
  if (day > now.slice(0, 10)) throw new Error('The date cannot be in the future.');
  return day === now.slice(0, 10) ? now : `${day} 00:00:00`;
}

export async function requireAccount(tx: SqlDriver, id: number): Promise<Account> {
  const account = await getAccount(tx, id);
  if (!account?.is_active) throw new Error('Choose an account.');
  return account;
}
const requireAmount = (amount: number) => { if (!(amount > 0)) throw new Error('Enter an amount greater than 0.'); };

export interface EntryInput { type: ManualType; amount: number; day: string; reference: string; description: string }

export async function saveEntry(db: Database, actor: Actor, accountId: number, input: EntryInput, id?: number): Promise<void> {
  requireBank(actor);
  requireAmount(input.amount);
  const at = entryTime(input.day);
  await db.write(async (tx) => {
    if (id) {
      const old = await tx.get<{ source: string; entry_date: string }>('SELECT source, entry_date FROM bank_entries WHERE id = ? AND deleted = 0', [id]);
      if (old?.source !== 'manual') throw new Error('Only entries typed by hand can be changed.');
      await tx.run(
        'UPDATE bank_entries SET entry_type = ?, direction = ?, amount = ?, entry_date = ?, reference = ?, description = ?, updated_at = ? WHERE id = ?',
        [input.type, ENTRY_TYPES[input.type].direction, toMoney(input.amount), old.entry_date.startsWith(input.day) ? old.entry_date : at,
          input.reference.trim(), input.description.trim(), utcNow(), id],
      );
    } else {
      await requireAccount(tx, accountId);
      await insertEntry(tx, { ...input, accountId, at, userId: actor.id });
    }
    await logAction(tx, actor, id ? 'BANK_ENTRY_EDIT' : 'BANK_ENTRY_ADD', { type: 'bank_account', id: accountId, details: `${input.type} ${input.amount}` });
  });
}

/** Deletes an entry typed by hand, or both sides of a transfer. */
export async function deleteEntry(db: Database, actor: Actor, id: number): Promise<void> {
  requireBank(actor);
  await db.write(async (tx) => {
    const row = await tx.get<{ source: string; transfer_uuid: string | null; account_id: number; entry_type: string; amount: number }>(
      'SELECT source, transfer_uuid, account_id, entry_type, amount FROM bank_entries WHERE id = ? AND deleted = 0', [id],
    );
    if (!row) throw new Error('This entry no longer exists.');
    if (row.source !== 'manual' && row.source !== 'transfer') throw new Error('This entry was made by a sale, the till or a cheque, so it cannot be deleted here.');
    await tx.run('UPDATE bank_entries SET deleted = 1, updated_at = ?1 WHERE deleted = 0 AND (id = ?2 OR (?3 IS NOT NULL AND transfer_uuid = ?3))', [utcNow(), id, row.transfer_uuid]);
    await logAction(tx, actor, 'BANK_ENTRY_DELETE', { type: 'bank_account', id: row.account_id, details: `${row.entry_type} ${row.amount}` });
  });
}

/** An account, or the cash drawer of the person's open shift. */
export type Place = number | 'till';

/** Moves money between two accounts, or between the drawer and an account. */
export async function moveMoney(
  db: Database, actor: Actor, input: { from: Place; to: Place; amount: number; day: string; reference: string; description: string },
): Promise<void> {
  requireBank(actor);
  requireAmount(input.amount);
  const { from, to, reference } = input;
  if (from === to) throw new Error('Choose two different places.');
  const amount = toMoney(input.amount);
  const note = input.description.trim();
  // The drawer belongs to the open shift, so its moves always happen now
  const at = from === 'till' || to === 'till' ? localNow() : entryTime(input.day);
  await db.write(async (tx) => {
    const source = from === 'till' ? null : await requireAccount(tx, from);
    const target = to === 'till' ? null : await requireAccount(tx, to);
    const common = { amount, at, reference, userId: actor.id };
    if (source && target) {
      const transfer = randomUUID();
      await insertEntry(tx, { ...common, accountId: source.id, type: 'transfer_out', description: note || `Transfer to ${target.name}`, source: 'transfer', transfer });
      await insertEntry(tx, { ...common, accountId: target.id, type: 'transfer_in', description: note || `Transfer from ${source.name}`, source: 'transfer', transfer });
    } else {
      const account = (source ?? target)!;
      const shift = await requireShift(tx, actor.id);
      await addTillEntryIn(tx, actor, target ? 'Cash Out' : 'Cash In', amount, `${target ? 'To' : 'From'} ${account.name}${note ? `: ${note}` : ''}`);
      await insertEntry(tx, {
        ...common, accountId: account.id, type: target ? 'till_deposit' : 'till_withdrawal', description: note, source: 'till', sourceRef: `shift:${shift.id}`,
      });
    }
    await logAction(tx, actor, 'BANK_TRANSFER', { type: 'bank_account', details: `${source?.name ?? 'Till'} to ${target?.name ?? 'Till'}: ${amount}` });
  });
}

const POSTING = {
  card: { type: 'card_sale', setting: 'bank_card_sales_account', label: 'Card payment' },
  bank_transfer: { type: 'transfer_sale', setting: 'bank_transfer_sales_account', label: 'Bank transfer' },
} as const;

/** The account chosen in Settings for card or bank transfer money, if any. */
async function postingAccount(tx: SqlDriver, method: string) {
  if (method !== 'card' && method !== 'bank_transfer') return null;
  const row = await tx.get<{ id: number }>(
    'SELECT id FROM bank_accounts WHERE uuid = (SELECT value FROM app_settings WHERE key = ?) AND deleted = 0 AND is_active = 1', [POSTING[method].setting],
  );
  return row && { id: row.id, ...POSTING[method] };
}

/** Adds the card and bank transfer parts of a sale to the chosen accounts. */
export async function postSale(tx: SqlDriver, parts: [string, number][], sale: { invoice: string; uuid: string; userId: number }) {
  for (const [method, amount] of parts) {
    const account = amount > 0 ? await postingAccount(tx, method) : null;
    if (!account) continue;
    await insertEntry(tx, {
      accountId: account.id, type: account.type, amount, reference: sale.invoice, description: `${account.label} - Invoice ${sale.invoice}`,
      source: 'sale', sourceRef: sale.uuid, userId: sale.userId,
    });
  }
}

/** Takes a card or bank transfer refund out of the same account its sales go to. */
export async function postRefund(tx: SqlDriver, method: string, amount: number, refund: { number: string; uuid: string; userId: number }) {
  const account = amount > 0 ? await postingAccount(tx, method) : null;
  if (!account) return;
  await insertEntry(tx, {
    accountId: account.id, type: 'withdrawal', amount, reference: refund.number, description: `Refund ${refund.number}`,
    source: 'sale', sourceRef: refund.uuid, userId: refund.userId,
  });
}

export interface PassbookRow {
  id: number; entry_date: string; entry_type: EntryType; direction: 'credit' | 'debit'; amount: number; reference: string; description: string;
  source: string; user: string; balance: number;
}
export interface Passbook { opening: number; money_in: number; money_out: number; closing: number; rows: PassbookRow[] }

/** One account's entries for some days, newest first, each with the balance after it. */
export async function getPassbook(db: Database, accountId: number, from: string, to: string, limit = 500, salesLimit?: SalesLimit | null): Promise<Passbook> {
  const { entries } = visible(salesLimit);
  const signed = "CASE WHEN direction = 'credit' THEN amount ELSE -amount END";
  const params = [accountId, from, to];
  const [sums, rows] = await Promise.all([
    db.get<{ opening: number; money_in: number; money_out: number }>(
      `SELECT ROUND(COALESCE(a.opening_balance, 0) + COALESCE(SUM(CASE WHEN e.entry_date < ?2 THEN ${signed} END), 0), 2) AS opening,
         ROUND(COALESCE(SUM(CASE WHEN e.entry_date >= ?2 AND direction = 'credit' THEN amount END), 0), 2) AS money_in,
         ROUND(COALESCE(SUM(CASE WHEN e.entry_date >= ?2 AND direction = 'debit' THEN amount END), 0), 2) AS money_out
       FROM bank_accounts a LEFT JOIN ${entries} e ON e.account_id = a.id AND e.deleted = 0 AND e.entry_date < date(?3, '+1 day') WHERE a.id = ?1`, params,
    ),
    db.all<PassbookRow>(
      `SELECT * FROM (
         SELECT e.id, e.entry_date, e.entry_type, e.direction, e.amount, COALESCE(e.reference, '') AS reference, COALESCE(e.description, '') AS description,
           e.source, COALESCE(u.username, e.cashier, '') AS user,
           ROUND((SELECT COALESCE(opening_balance, 0) FROM bank_accounts WHERE id = ?1) + SUM(${signed}) OVER (ORDER BY e.entry_date, e.id ROWS UNBOUNDED PRECEDING), 2) AS balance
         FROM ${entries} e LEFT JOIN users u ON u.id = e.user_id WHERE e.account_id = ?1 AND e.deleted = 0 AND e.entry_date < date(?3, '+1 day'))
       WHERE entry_date >= ?2 ORDER BY entry_date DESC, id DESC LIMIT ?4`, [...params, limit],
    ),
  ]);
  const s = sums!;
  return { ...s, closing: toMoney(s.opening + s.money_in - s.money_out), rows };
}

export const getEntry = (db: Database, id: number) =>
  db.get<{ id: number; entry_type: ManualType; amount: number; day: string; reference: string; description: string }>(
    `SELECT id, entry_type, amount, date(entry_date) AS day, COALESCE(reference, '') AS reference, COALESCE(description, '') AS description
     FROM bank_entries WHERE id = ? AND deleted = 0 AND source = 'manual'`, [id],
  );
