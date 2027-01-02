import type { Database } from '@/db/database';
import { LATEST_VERSION } from '@/db/migrations';
import type { SqlDriver, SqlValue } from '@/db/types';
import { logAction } from './audit';
import { randomInvoicePrefix } from './invoicePrefix';
import type { Actor } from './permissions';
import { localNow } from './time';

/** A backup is one database file, encrypted with the shop's own password, with the product photos inside. */
export interface BackupInfo { shop: string; created_at: string }

export const MIN_BACKUP_PASSWORD = 8;
const REMIND_AFTER_DAYS = 7;

export const needsBackup = (lastBackup: string, now = new Date()) =>
  !lastBackup || now.getTime() - new Date(lastBackup.replace(' ', 'T')).getTime() > REMIND_AFTER_DAYS * 86_400_000;

export async function writeBackup(
  db: Database, actor: Actor, path: string, password: string, readPhoto: (name: string) => Promise<Uint8Array | null>,
): Promise<void> {
  if (actor.role !== 'admin') throw new Error('Only an admin can make a backup.');
  if (password.length < MIN_BACKUP_PASSWORD) throw new Error(`The backup password must have at least ${MIN_BACKUP_PASSWORD} characters.`);
  const time = localNow();
  await db.alone(async (c) => {
    await c.run('ATTACH DATABASE ? AS backup KEY ?', [path, password]);
    try {
      await c.get("SELECT sqlcipher_export('backup')");
      await c.exec(`
        PRAGMA backup.user_version = ${LATEST_VERSION};
        CREATE TABLE backup.backup_info (shop TEXT NOT NULL, created_at TEXT NOT NULL);
        CREATE TABLE backup.backup_photos (name TEXT PRIMARY KEY, data BLOB NOT NULL);`);
      await c.run("INSERT INTO backup.backup_info SELECT COALESCE((SELECT value FROM main.app_settings WHERE key = 'bill_name'), ''), ?", [time]);
      const photos = await c.all<{ image_path: string }>("SELECT DISTINCT image_path FROM main.products WHERE COALESCE(image_path, '') <> '' AND deleted = 0");
      for (const { image_path } of photos) {
        const data = await readPhoto(image_path);
        if (data) await c.run('INSERT INTO backup.backup_photos (name, data) VALUES (?, ?)', [image_path, data]);
      }
    } finally {
      await c.exec('DETACH DATABASE backup');
    }
  });
  await logAction(db, actor, 'BACKUP', {});
}

export const saveBackupTime = (db: Database) =>
  db.run("INSERT OR REPLACE INTO app_settings (key, value) VALUES ('last_backup_at', ?)", [localNow()]);

/** Opens a backup next to the app's own data and checks it. */
function withBackup<T>(db: Database, path: string, password: string, work: (c: SqlDriver, info: BackupInfo, version: number) => Promise<T>): Promise<T> {
  return db.alone(async (c) => {
    try {
      await c.run('ATTACH DATABASE ? AS backup KEY ?', [path, password]);
      await c.get('SELECT COUNT(*) AS n FROM backup.sqlite_master');
    } catch {
      await c.exec('DETACH DATABASE backup').catch(() => undefined);
      throw new Error('The password is wrong, or this file is not a MariaPoS backup.');
    }
    try {
      if (!(await c.get("SELECT 1 AS found FROM backup.sqlite_master WHERE name = 'backup_info'"))) throw new Error('This file is not a MariaPoS backup.');
      const version = (await c.get<{ user_version: number }>('PRAGMA backup.user_version'))!.user_version;
      if (version > LATEST_VERSION) throw new Error('This backup was made by a newer version of the app. Update the app first.');
      const check = await c.get<{ quick_check: string }>('PRAGMA backup.quick_check(1)').catch(() => null);
      const info = await c.get<BackupInfo>('SELECT shop, created_at FROM backup.backup_info');
      if (check?.quick_check !== 'ok' || !info) throw new Error('This backup file is damaged. Use another one.');
      return await work(c, info, version);
    } finally {
      await c.exec('DETACH DATABASE backup');
    }
  });
}

export const readBackupInfo = (db: Database, path: string, password: string) => withBackup(db, path, password, async (_c, info) => info);

/** Copies a backup into a new database file with this phone's own key. The data in use is only read. */
export const copyBackup = (
  db: Database, path: string, password: string, target: { path: string; key: string }, savePhoto: (name: string, data: Uint8Array) => Promise<void>,
) => withBackup(db, path, password, async (c, _info, version) => {
  await c.run('ATTACH DATABASE ? AS fresh KEY ?', [target.path, target.key]);
  try {
    await c.get("SELECT sqlcipher_export('fresh', 'backup')");
    await c.exec(`DROP TABLE fresh.backup_info; DROP TABLE fresh.backup_photos; PRAGMA fresh.user_version = ${version};`);
  } finally {
    await c.exec('DETACH DATABASE fresh');
  }
  // One at a time, so many photos do not fill the memory
  for (const { name } of await c.all<{ name: string }>('SELECT name FROM backup.backup_photos')) {
    const photo = await c.get<{ data: Uint8Array }>('SELECT data FROM backup.backup_photos WHERE name = ?', [name]);
    await savePhoto(name, photo!.data);
  }
});

/** These belong to the phone, not to the shop's data. */
const OWN_TABLES = ['active_license', 'trial_period'] as const;
const OWN_SETTINGS = `('cloud_panel_url', 'sms_enabled', 'sms_credits_remaining', 'cloud_sync_status', 'waiter_link',
  'printer_address', 'printer_name', 'kitchen_printer_address', 'kitchen_printer_name',
  'kot_buns_printer_address', 'kot_buns_printer_name', 'kot_beverages_printer_address', 'kot_beverages_printer_name',
  'scale_enabled', 'scale_port', 'scale_unit')`;

/** Makes a restored database this phone's own: with its license, and with a new bill prefix. */
export async function adoptBackup(current: Database, restored: Database, info: BackupInfo): Promise<void> {
  const settings = await current.all<{ key: string; value: string }>(`SELECT key, value FROM app_settings WHERE key IN ${OWN_SETTINGS}`);
  const own = await Promise.all(OWN_TABLES.map(async (table) => ({ table, rows: await current.all<Record<string, SqlValue>>(`SELECT * FROM ${table}`) })));
  await restored.write(async (tx) => {
    for (const { table, rows } of own) {
      await tx.run(`DELETE FROM ${table}`);
      for (const row of rows) {
        const columns = Object.keys(row);
        await tx.run(`INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`, Object.values(row));
      }
    }
    await tx.run(`DELETE FROM app_settings WHERE key IN ${OWN_SETTINGS}`);
    const changes = [
      ...settings,
      // Bills made after the backup may already be in the cloud. With the old prefix, new bills would get the same numbers.
      { key: 'invoice_prefix', value: randomInvoicePrefix() },
      { key: 'last_backup_at', value: info.created_at },
    ];
    for (const { key, value } of changes) await tx.run('INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?)', [key, value]);
    await logAction(tx, { id: null, username: '' }, 'RESTORE', { details: `Backup of ${info.created_at}` });
  });
}
