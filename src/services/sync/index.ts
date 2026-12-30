import type { Database } from '@/db/database';
import { refreshCheques } from '../cheques';
import { callCloud, getLicenseStatus, refreshLicense } from '../license';
import { localNow, utcNow } from '../time';
import { fetchChanges, saveChanges } from './pull';
import { buildRounds } from './push';

const EPOCH = '1970-01-01T00:00:00';

export interface SyncStatus {
  /** Local time of the last try. */
  at: string;
  /** Local time everything last worked. */
  lastOk: string;
  ok: boolean;
  message: string;
}

const KEYS = { push: 'cloud_push_watermark', pull: 'cloud_pull_watermark', account: 'cloud_sync_account', status: 'cloud_sync_status' };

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
  await db.run(`DELETE FROM app_settings WHERE key IN ('${KEYS.push}', '${KEYS.pull}', '${KEYS.account}')`);
}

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

    const changes = await fetchChanges((path) => callCloud(db, path, { timeoutMs: 120_000 }), (await read(db, KEYS.pull)) || EPOCH);
    const failed = await saveChanges(db, changes);
    // Older than every answer, so a change made while we were reading is read again next time
    await save(db, KEYS.pull, changes.serverTime);
    if (failed) message = `${failed} change(s) from the cloud could not be saved on this phone.`;
    await refreshLicense(db); // brings the SMS credit too
  } catch (error) {
    message = error instanceof Error ? error.message : 'Sync did not finish. Try again.';
  }
  const at = localNow();
  const status: SyncStatus = {
    at, ok: !message, message: message || 'Everything is up to date.', lastOk: message ? (await getSyncStatus(db))?.lastOk ?? '' : at,
  };
  await save(db, KEYS.status, JSON.stringify(status));
  return status;
}
