import { Directory, File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import type { Database } from '@/db/database';
import { buildDatabase } from '@/db/open';
import { adoptBackup, copyBackup, readBackupInfo, writeBackup, type BackupInfo } from '@/services/backup';
import type { Actor } from '@/services/permissions';
import { readPhoto, savePhoto } from '@/services/productImages';
import { localNow } from '@/services/time';

const TYPE = 'application/octet-stream';
const RESTORE_FILE = 'restore.mariapos';
/** SQLite needs a plain path, not a file:// address. */
const pathOf = (file: File) => decodeURIComponent(file.uri.replace(/^file:\/\//, ''));

function clearCache() {
  for (const item of new Directory(Paths.cache).list()) if (item instanceof File && /\.mariapos(-journal)?$/.test(item.uri)) item.delete();
}

/** Makes the backup in the app's temporary folder. It is only safe once it has been sent or saved somewhere else. */
export async function createBackup(db: Database, actor: Actor, password: string, shop: string): Promise<File> {
  clearCache();
  const name = shop.replace(/[^a-z0-9]+/gi, '-').replace(/^-+|-+$/g, '').slice(0, 30);
  const file = new File(Paths.cache, `${['MariaPoS', name, localNow().slice(0, 16).replace(/[^0-9]+/g, '-')].filter(Boolean).join('-')}.mariapos`);
  try {
    await writeBackup(db, actor, pathOf(file), password, readPhoto);
    await readBackupInfo(db, pathOf(file), password); // proves that it opens again
  } catch (error) {
    if (file.exists) file.delete();
    throw error;
  }
  return file;
}

export const shareBackup = (file: File) => Sharing.shareAsync(file.uri, { mimeType: TYPE, dialogTitle: 'Send the backup' });

/** Saves a copy in a folder the person chooses. Returns false if they close the window. */
export async function saveBackup(file: File): Promise<boolean> {
  let folder: Directory;
  try {
    folder = await Directory.pickDirectoryAsync();
  } catch (error) {
    if (/cancel/i.test(String(error))) return false;
    throw error;
  }
  const data = await file.bytes();
  const copy = folder.createFile(file.name, TYPE);
  await copy.write(data);
  if ((await copy.bytes()).length !== data.length) throw new Error('The backup was not saved completely. Check the free space.');
  return true;
}

/** Lets the person choose a backup and copies it into the app. */
export async function pickBackup(): Promise<{ file: File; name: string } | null> {
  const picked = await File.pickFileAsync({ mimeTypes: '*/*' });
  if (picked.canceled) return null;
  clearCache();
  const file = new File(Paths.cache, RESTORE_FILE);
  await picked.result.copy(file);
  return { file, name: picked.result.name };
}

export const checkBackup = (db: Database, file: File, password: string) => readBackupInfo(db, pathOf(file), password);

/** Builds a new database from the backup. Nothing changes until the app switches to it. */
export const prepareRestore = (db: Database, file: File, password: string, info: BackupInfo) => buildDatabase(
  (path, key) => copyBackup(db, pathOf(file), password, { path, key }, savePhoto),
  (restored) => adoptBackup(db, restored, info),
);
