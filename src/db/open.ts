import { getRandomBytesAsync } from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import * as SQLite from 'expo-sqlite';
import { Database } from './database';
import { migrate } from './migrations';
import type { SqlDriver } from './types';

const DB_NAME = 'mariapos.db';
const KEY_NAME = 'db_key';

let opening: Promise<Database> | null = null;

/** Opens the encrypted database once and shares it. A failed attempt can be retried. */
export function openDatabase(): Promise<Database> {
  opening ??= open().catch((error) => {
    opening = null;
    throw error;
  });
  return opening;
}

async function open(): Promise<Database> {
  const connection = await SQLite.openDatabaseAsync(DB_NAME);
  try {
    // Without SQLCipher, PRAGMA key is silently ignored and the data would be stored unencrypted
    if (!(await connection.getFirstAsync('PRAGMA cipher_version'))) {
      throw new Error('This build has no database encryption. Install the full app, not Expo Go.');
    }
    await connection.execAsync(`PRAGMA key = "x'${await databaseKey()}'"`);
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
    return db;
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
    get: <T>(sql: string, params: (string | number | null)[] = []) => connection.getFirstAsync<T>(sql, params),
    all: <T>(sql: string, params: (string | number | null)[] = []) => connection.getAllAsync<T>(sql, params),
  };
}
