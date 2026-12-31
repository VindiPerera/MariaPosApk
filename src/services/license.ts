import * as SecureStore from 'expo-secure-store';
import { DEFAULT_CLOUD_URL, TRIAL_PERIOD_DAYS } from '@/config/app';
import type { Database } from '@/db/database';

const TOKEN_KEY = 'license_token';
const DAY_MS = 86_400_000;
/** Stored for a license that never expires (the server sends null). */
const LIFETIME = '9999-12-31T00:00:00.000Z';

export interface LicenseStatus {
  valid: boolean;
  kind: 'none' | 'trial' | 'license';
  message: string;
  username?: string;
  /** null = lifetime */
  expiresAt?: string | null;
  daysRemaining: number;
  trialAvailable: boolean;
}

interface LicenseRow { username: string; expiry_date: string; is_suspended: number }

/** Reads saved data only, so the app keeps working offline. */
export async function getLicenseStatus(db: Database, now = new Date()): Promise<LicenseStatus> {
  const license = await db.get<LicenseRow>(
    'SELECT username, expiry_date, is_suspended FROM active_license WHERE is_active = 1 ORDER BY id DESC LIMIT 1',
  );
  const trial = await db.get<{ end_date: string }>('SELECT end_date FROM trial_period ORDER BY id DESC LIMIT 1');
  const daysLeft = (date: string) => Math.max(0, Math.ceil((Date.parse(date) - now.getTime()) / DAY_MS));
  const trialAvailable = !trial;

  const licenseStatus = license && {
    kind: 'license' as const,
    username: license.username,
    expiresAt: license.expiry_date === LIFETIME ? null : license.expiry_date,
    trialAvailable,
  };
  if (license && licenseStatus && !license.is_suspended && Date.parse(license.expiry_date) >= now.getTime()) {
    return { ...licenseStatus, valid: true, message: 'Active', daysRemaining: daysLeft(license.expiry_date) };
  }
  if (trial && Date.parse(trial.end_date) >= now.getTime()) {
    return {
      valid: true, kind: 'trial', message: 'Trial active', expiresAt: trial.end_date,
      daysRemaining: daysLeft(trial.end_date), trialAvailable,
    };
  }
  if (license && licenseStatus) {
    const message = license.is_suspended ? 'License suspended' : 'License expired';
    return { ...licenseStatus, valid: false, message, daysRemaining: 0 };
  }
  if (trial) {
    return {
      valid: false, kind: 'trial', message: 'Trial period expired', expiresAt: trial.end_date,
      daysRemaining: 0, trialAvailable,
    };
  }
  return { valid: false, kind: 'none', message: 'No active license', daysRemaining: 0, trialAvailable };
}

export async function startTrial(db: Database, now = new Date()): Promise<void> {
  await db.write(async (tx) => {
    if (await tx.get('SELECT 1 AS found FROM trial_period LIMIT 1')) {
      throw new Error('The trial has already been used on this phone.');
    }
    const end = new Date(now.getTime() + TRIAL_PERIOD_DAYS * DAY_MS);
    await tx.run('INSERT INTO trial_period (start_date, end_date, trial_days) VALUES (?, ?, ?)', [
      now.toISOString(), end.toISOString(), TRIAL_PERIOD_DAYS,
    ]);
  });
}

export async function getCloudUrl(db: Database): Promise<string> {
  const row = await db.get<{ value: string }>("SELECT value FROM app_settings WHERE key = 'cloud_panel_url'");
  return row?.value || DEFAULT_CLOUD_URL;
}

/** The license account of this shop, or '' on a free trial. */
export const getOwnerName = async (db: Database) =>
  (await db.get<{ username: string }>('SELECT username FROM active_license WHERE is_active = 1 ORDER BY id DESC LIMIT 1'))?.username ?? '';

/** Proves that the shop's owner is here. It signs in again, so the license on this phone stays valid too. */
export async function verifyOwner(db: Database, password: string): Promise<void> {
  const owner = await getOwnerName(db);
  if (!owner) throw new Error('This phone is not signed in with a license account.');
  await activateLicense(db, owner, password, await getCloudUrl(db));
}

/** Signs in with the shop's license account and saves the result for offline use. */
export async function activateLicense(
  db: Database, username: string, password: string, serverUrl: string,
): Promise<void> {
  const name = username.trim();
  const url = cleanServerUrl(serverUrl);
  if (!name || !password) throw new Error('Enter the license username and password.');

  let response: Response;
  try {
    response = await request(`${url}/api/license/validate`, 15_000, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: name, password }),
    });
  } catch {
    throw new Error('Cannot reach the license server. Check your internet connection.');
  }
  const data = await readJson(response);
  if (response.status === 401) throw new Error(text(data?.message) || 'Invalid username or password.');
  if (!response.ok) throw new Error(`The license server had a problem (${response.status}). Try again later.`);
  const token = text(data?.token);
  const expiry = parseExpiry(data);
  if (!token || !expiry) throw new Error('The license server sent an unexpected answer. Try again later.');

  // The token goes to the Android Keystore. The desktop's api_token column stays empty.
  await SecureStore.setItemAsync(TOKEN_KEY, token);
  const now = new Date().toISOString();
  await db.write(async (tx) => {
    await tx.run('UPDATE active_license SET is_active = 0');
    await tx.run(
      `INSERT INTO active_license (username, activation_date, expiry_date, is_suspended, last_verified_at, is_active)
       VALUES (?, ?, ?, ?, ?, 1)`,
      [name, now, expiry, data?.is_suspended ? 1 : 0, now],
    );
    await tx.run("INSERT OR REPLACE INTO app_settings (key, value) VALUES ('cloud_panel_url', ?)", [url]);
  });
}

/**
 * Asks the server for the current license. Being offline or a server fault changes nothing;
 * only a clear "not authorised" suspends the license. Returns whether the server answered.
 */
export async function refreshLicense(db: Database): Promise<boolean> {
  const token = await SecureStore.getItemAsync(TOKEN_KEY);
  if (!token) return false;
  let response: Response;
  try {
    response = await request(`${await getCloudUrl(db)}/api/license/status`, 8_000, {
      headers: { Accept: 'application/json', Authorization: `Bearer ${token}` },
    });
  } catch {
    return false;
  }
  const now = new Date().toISOString();
  if (response.status === 401) {
    await db.run('UPDATE active_license SET is_suspended = 1, last_verified_at = ? WHERE is_active = 1', [now]);
    return true;
  }
  if (!response.ok) return false;
  const data = await readJson(response);
  const expiry = parseExpiry(data);
  if (!expiry) return false;
  await db.run(
    'UPDATE active_license SET expiry_date = ?, is_suspended = ?, last_verified_at = ? WHERE is_active = 1',
    [expiry, data?.is_suspended ? 1 : 0, now],
  );
  if (data && 'sms_credits_remaining' in data) {
    await saveSmsCredits(db, Number(data.sms_credits_remaining) || 0, !!data.sms_enabled);
  }
  return true;
}

export async function saveSmsCredits(db: Database, credits: number, enabled = true): Promise<void> {
  await db.run(
    "INSERT OR REPLACE INTO app_settings (key, value) VALUES ('sms_credits_remaining', ?), ('sms_enabled', ?)",
    [String(credits), enabled ? '1' : '0'],
  );
}

/** The cloud answered, but could not do this one thing. Other requests can still work. */
export class CloudFault extends Error {
  constructor(message: string, readonly status = 0) { super(message); }
}

/** Calls the cloud as this shop. Errors are worded for the person using the app. */
export async function callCloud(db: Database, path: string, options: { body?: unknown; timeoutMs?: number } = {}): Promise<Record<string, unknown>> {
  const token = await SecureStore.getItemAsync(TOKEN_KEY);
  if (!token) throw new Error('Sign in with a license first, under Settings, License.');
  let response: Response;
  try {
    response = await request(`${await getCloudUrl(db)}/api/${path}`, options.timeoutMs ?? 60_000, {
      method: options.body === undefined ? 'GET' : 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
    });
  } catch {
    throw new Error('Cannot reach the cloud. Check your internet connection.');
  }
  if (response.status === 401) throw new Error('The cloud did not accept this license. Sign in again under Settings, License.');
  const data = await readJson(response);
  if (!response.ok || !data) throw new CloudFault(`The cloud had a problem (${response.status}). Try again later.`, response.status);
  return data;
}

/** Passwords and tokens are sent to this address, so it must be HTTPS. */
export function cleanServerUrl(value: string): string {
  const url = value.trim().replace(/\/+$/, '');
  if (!/^https:\/\/[^\s/]+/i.test(url)) throw new Error('The server address must start with https://');
  return url;
}

type Json = Record<string, unknown> | null;

const text = (value: unknown) => (typeof value === 'string' ? value : '');

/** null means the answer had no usable expiry, which must never count as a lifetime license. */
function parseExpiry(data: Json): string | null {
  if (!data || !('license_expires_at' in data)) return null;
  if (data.license_expires_at === null) return LIFETIME;
  const time = Date.parse(text(data.license_expires_at));
  return Number.isNaN(time) ? null : new Date(time).toISOString();
}

async function readJson(response: Response): Promise<Json> {
  try {
    const data: unknown = await response.json();
    return data && typeof data === 'object' ? (data as Json) : null;
  } catch {
    return null;
  }
}

async function request(url: string, timeoutMs: number, init: RequestInit): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}
