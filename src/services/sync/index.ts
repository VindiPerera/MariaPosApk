import type { Database } from '@/db/database';
import { refreshCheques } from '../cheques';
import { callCloud, CloudFault, getLicenseStatus, refreshLicense } from '../license';
import { localNow, utcNow } from '../time';
import { fetchChanges, saveChanges, type Late } from './pull';
import { buildRounds } from './push';
import { pullSales, SALES_STATE } from './sales';

const EPOCH = '1970-01-01T00:00:00';

export interface SyncStatus {
  /** Local time of the last try. */
  at: string;
  /** Local time everything last worked. */
  lastOk: string;
  ok: boolean;
  message: string;
  /** 'ok' or what went wrong, for the upload and each list that is downloaded. */
  steps?: Record<string, string>;
}

/** The same parts as in the desktop's sync status. */
export const STEP_LABELS: Record<string, string> = {
  push: 'Upload (sales, stock, shifts…)', suppliers: 'Suppliers', tax_classes: 'Tax classes', products: 'Products', product_suppliers: 'Product suppliers',
  stock_adjustments: 'Stock adjustments', stock_history: 'Stock history', grr_sessions: 'Deliveries', supplier_credit_bills: 'Supplier bills',
  supplier_credit_payments: 'Supplier payments', expense_categories: 'Expense categories', expense_range_plans: 'Repeating expenses', expenses: 'Expenses',
  customers: 'Customers', customer_credit_bills: 'Customer bills', customer_credit_payments: 'Customer payments', bank_accounts: 'Bank accounts',
  bank_entries: 'Bank entries', bank_cheques: 'Cheques', bank_cheque_events: 'Cheque history',
  sales: 'Sales of other devices',
};

// The name of `pull` is new in 1.3.2, so every phone downloads everything once more and gets what 1.3.1 and older missed.
const KEYS = { push: 'cloud_push_watermark', pull: 'cloud_pull_time', late: 'cloud_pull_late', account: 'cloud_sync_account', status: 'cloud_sync_status' };

const read = async (db: Database, key: string) => (await db.get<{ value: string }>('SELECT value FROM app_settings WHERE key = ?', [key]))?.value ?? '';
const save = (db: Database, key: string, value: string) => db.run('INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?)', [key, value]);

export async function getSyncStatus(db: Database): Promise<SyncStatus | null> {
  try { return JSON.parse(await read(db, KEYS.status)) as SyncStatus; } catch { return null; }
}

/** The shop account in the cloud, when a different one was used here before. */
export async function getChangedAccount(db: Database): Promise<{ from: string; to: string } | null> {
  const [from, { username: to = '' }] = await Promise.all([read(db, KEYS.account), getLicenseStatus(db)]);
  return from && to && from !== to ? { from, to } : null;
}

/** Sends everything on this phone to the account that is signed in now, and downloads everything it has. */
export async function acceptAccount(db: Database): Promise<void> {
  await db.write(async (tx) => {
    await tx.run(`DELETE FROM app_settings WHERE key IN ('${KEYS.push}', '${KEYS.pull}', '${KEYS.late}', '${KEYS.account}', '${SALES_STATE}')`);
    await tx.run('DELETE FROM cloud_sales');
  });
}

const readLate = async (db: Database): Promise<Late> => {
  try { return JSON.parse(await read(db, KEYS.late)) as Late; } catch { return {}; }
};

let running: Promise<SyncStatus> | null = null;

/** Sends this phone's changes, then downloads those of other devices. Never runs twice at once, and never throws. */
export function sync(db: Database): Promise<SyncStatus> {
  running ??= runSync(db).finally(() => { running = null; });
  return running;
}

/** Waits for a sync that is still going on. */
export const syncFinished = async (): Promise<void> => { await running; };

async function runSync(db: Database): Promise<SyncStatus> {
  let message = '';
  let steps: Record<string, string> = {};
  try {
    const { username = '', valid, kind } = await getLicenseStatus(db);
    if (!username) throw new Error('Cloud sync needs a license. Sign in under Settings, License.');
    if (kind !== 'license' || !valid) throw new Error('The license is not active, so nothing was synced.');
    if (await getChangedAccount(db)) throw new Error('This phone was synced with another license account. Open Settings, Cloud sync to continue.');

    await refreshCheques(db);
    const since = (await read(db, KEYS.push)) || EPOCH;
    // Read in one step, so no sale is seen halfway. The next sync starts a little earlier, to miss nothing.
    const { rounds, start } = await db.write(async (tx) => ({ start: utcNow(new Date(Date.now() - 60_000)), rounds: await buildRounds(tx, since) }));
    for (const body of rounds) {
      const answer = await callCloud(db, 'sync', { body, timeoutMs: 120_000 });
      if (answer.status !== 'ok') throw new Error('The cloud did not accept the data. Try again later.');
      // From the first accepted row on, this phone belongs to that account
      await save(db, KEYS.account, username);
    }
    await save(db, KEYS.push, start);
    steps = { push: 'ok' };

    const get = (path: string) => callCloud(db, path, { timeoutMs: 120_000 });
    const changes = await fetchChanges(get, (await read(db, KEYS.pull)) || EPOCH, await readLate(db));
    const failed = await saveChanges(db, changes);
    const lost = Object.values(failed).reduce((sum, n) => sum + n, 0);
    // Older than every answer, so a change made while we were reading is read again next time. When a row could not be
    // saved, both stay as they were: the next sync downloads it again, with the rows that need it.
    if (!lost) {
      await db.write(async (tx) => {
        await tx.run('INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?), (?, ?)', [KEYS.pull, changes.serverTime, KEYS.late, JSON.stringify(changes.late)]);
      });
    }
    steps = { ...steps, ...changes.steps };
    for (const [key, n] of Object.entries(failed)) steps[key] = `${n} could not be saved.`;
    const waiting = Object.keys(changes.late).length;
    if (waiting) message = `${waiting} part(s) could not be downloaded. Sync will try again.`;
    if (lost) message = `${lost} change(s) from the cloud could not be saved on this phone. Sync will try again.`;
    try {
      await pullSales(db, get);
      steps.sales = 'ok';
    } catch (error) {
      if (!(error instanceof CloudFault)) throw error; // no connection, or signed out
      // Nothing else needs these. A cloud panel that cannot send them yet is no reason for a warning after every sync.
      steps.sales = error.status === 404 ? 'The cloud panel must be updated first.' : error.message;
      if (error.status !== 404) message ||= 'The sales of other devices could not be downloaded. Sync will try again.';
    }
    await refreshLicense(db); // brings the SMS credit too
  } catch (error) {
    message = error instanceof Error ? error.message : 'Sync did not finish. Try again.';
    if (!steps.push) steps = { push: message };
  }
  const at = localNow();
  const status: SyncStatus = {
    at, ok: !message, message: message || 'Everything is up to date.', lastOk: message ? (await getSyncStatus(db))?.lastOk ?? '' : at, steps,
  };
  await save(db, KEYS.status, JSON.stringify(status));
  return status;
}
