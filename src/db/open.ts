import { isRunningInExpoGo } from 'expo';
import { getRandomBytesAsync, randomUUID } from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import * as SQLite from 'expo-sqlite';
import { Database } from './database';
import { migrate } from './migrations';
import type { SqlDriver, SqlValue } from './types';

const FIRST_NAME = 'mariapos.db';
/** Expo Go has no encryption. It is allowed there for trying the app while developing, never in an installed APK. */
const UNENCRYPTED = __DEV__ && isRunningInExpoGo();
const KEY_NAME = 'db_key';
/** Which file is in use. A restore builds a new file and then changes only this, so it can never stop halfway. */
const FILE_NAME = 'db_name';

interface Open { db: Database; close: () => Promise<void>; name: string }
let opening: Promise<Open> | null = null;

/** Opens the encrypted database once and shares it. A failed attempt can be retried. */
export async function openDatabase(): Promise<Database> {
  opening ??= activeName().then(connect).catch((error) => {
    opening = null;
    throw error;
  });
  return (await opening).db;
}

const activeName = async () => (await SecureStore.getItemAsync(FILE_NAME)) ?? FIRST_NAME;

/**
 * Makes a second database next to the one in use, which is not touched. `fill` creates the file and `finish` gets it
 * opened and up to date. Returns its name for switchDatabase().
 */
export async function buildDatabase(fill: (path: string, key: string) => Promise<void>, finish: (db: Database) => Promise<void>): Promise<string> {
  const name = `mariapos-${randomUUID()}.db`;
  try {
    await fill(`${SQLite.defaultDatabaseDirectory}/${name}`, `x'${await databaseKey()}'`);
    const fresh = await connect(name);
    try { await finish(fresh.db); } finally { await fresh.close(); }
    return name;
  } catch (error) {
    await SQLite.deleteDatabaseAsync(name).catch(() => undefined);
    throw error;
  }
}

/** Uses the new database from now on and removes the old one. If the new one does not open, the old one stays. */
export async function switchDatabase(name: string): Promise<void> {
  await openDatabase();
  const old = await opening!;
  opening = null;
  await old.close();
  await SecureStore.setItemAsync(FILE_NAME, name);
  try {
    await openDatabase();
  } catch (error) {
    await SecureStore.setItemAsync(FILE_NAME, old.name);
    await SQLite.deleteDatabaseAsync(name).catch(() => undefined);
    throw error;
  }
  // A leftover file is encrypted and does no harm
  await SQLite.deleteDatabaseAsync(old.name).catch(() => undefined);
}

async function connect(name: string): Promise<Open> {
  const connection = await SQLite.openDatabaseAsync(name);
  try {
    // Without SQLCipher, PRAGMA key is silently ignored and the data would be stored unencrypted
    if (!UNENCRYPTED) {
      if (!(await connection.getFirstAsync('PRAGMA cipher_version'))) throw new Error('This build has no database encryption. Install the full app.');
      await connection.execAsync(`PRAGMA key = "x'${await databaseKey()}'"`);
    }
    try {
      await connection.getFirstAsync('SELECT COUNT(*) FROM sqlite_master');
    } catch {
      throw new Error('The saved data could not be unlocked. Do not uninstall the app. Contact support.');
    }
    await connection.execAsync(
      'PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 30000;',
    );
    const db = new Database(toDriver(connection));
    await migrate(db);
    return { db, name, close: () => connection.closeAsync() };
  } catch (error) {
    await connection.closeAsync().catch(() => undefined);
    throw error;
  }
}

/** A random key per phone, kept in the Android Keystore. It is never written into the code. */
async function databaseKey(): Promise<string> {
  const saved = await SecureStore.getItemAsync(KEY_NAME);
  if (saved) return saved;
  const bytes = await getRandomBytesAsync(32);
  const key = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  await SecureStore.setItemAsync(KEY_NAME, key);
  return key;
}

function toDriver(connection: SQLite.SQLiteDatabase): SqlDriver {
  return {
    exec: (sql) => connection.execAsync(sql),
    run: (sql, params = []) => connection.runAsync(sql, params),
    get: <T>(sql: string, params: SqlValue[] = []) => connection.getFirstAsync<T>(sql, params),
    all: <T>(sql: string, params: SqlValue[] = []) => connection.getAllAsync<T>(sql, params),
  };
}
