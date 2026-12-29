import type { Database } from '@/db/database';
import { activateLicense, cleanServerUrl, getLicenseStatus, refreshLicense, startTrial } from '@/services/license';
import { createTestDb } from './testDb';

const URL = 'https://cloud.example';
const inDays = (days: number) => new Date(Date.now() + days * 86_400_000);
const reply = (status: number, body: unknown) =>
  ({ status, ok: status >= 200 && status < 300, json: async () => body }) as Response;
const fetchMock = jest.fn<Promise<Response>, [string, RequestInit]>();

let db: Database;
beforeEach(async () => {
  db = await createTestDb();
  fetchMock.mockReset();
  globalThis.fetch = fetchMock as unknown as typeof fetch;
});

const activate = (license_expires_at: string | null, is_suspended = false) => {
  fetchMock.mockResolvedValueOnce(reply(200, { status: 'ok', token: 'tok', license_expires_at, is_suspended }));
  return activateLicense(db, 'shop', 'pw', `${URL}/`);
};

test('trial lasts 10 days and works once', async () => {
  expect(await getLicenseStatus(db)).toMatchObject({ valid: false, kind: 'none', trialAvailable: true });
  await startTrial(db);
  expect(await getLicenseStatus(db)).toMatchObject({ valid: true, kind: 'trial', daysRemaining: 10 });
  expect(await getLicenseStatus(db, inDays(9.5))).toMatchObject({ valid: true, daysRemaining: 1 });
  expect(await getLicenseStatus(db, inDays(11))).toMatchObject({ valid: false, message: 'Trial period expired' });
  await expect(startTrial(db)).rejects.toThrow('already been used');
});

test('activation is saved for offline use and expires on time', async () => {
  await activate(inDays(30).toISOString());
  expect(fetchMock.mock.calls[0][0]).toBe(`${URL}/api/license/validate`);
  expect(await getLicenseStatus(db)).toMatchObject({ valid: true, kind: 'license', username: 'shop' });
  expect(await getLicenseStatus(db, inDays(31))).toMatchObject({ valid: false, message: 'License expired' });
  expect(await db.get('SELECT api_token FROM active_license')).toEqual({ api_token: null });
});

test('null expiry is lifetime, but a missing or bad expiry is refused', async () => {
  await activate(null);
  expect(await getLicenseStatus(db, inDays(9999))).toMatchObject({ valid: true, expiresAt: null });
  fetchMock.mockResolvedValueOnce(reply(200, { token: 'tok' }));
  await expect(activateLicense(db, 'shop', 'pw', URL)).rejects.toThrow('unexpected answer');
  await expect(activate('soon')).rejects.toThrow('unexpected answer');
});

test('wrong login and no connection give clear errors', async () => {
  fetchMock.mockResolvedValueOnce(reply(401, { message: 'Invalid username or password.' }));
  await expect(activateLicense(db, 'shop', 'bad', URL)).rejects.toThrow('Invalid username');
  fetchMock.mockRejectedValueOnce(new Error('offline'));
  await expect(activateLicense(db, 'shop', 'pw', URL)).rejects.toThrow('internet connection');
  expect(await getLicenseStatus(db)).toMatchObject({ valid: false, kind: 'none' });
});

test('refresh: offline and server faults change nothing, 401 suspends', async () => {
  await activate(inDays(30).toISOString());
  fetchMock.mockRejectedValueOnce(new Error('offline'));
  expect(await refreshLicense(db)).toBe(false);
  fetchMock.mockResolvedValueOnce(reply(500, {}));
  expect(await refreshLicense(db)).toBe(false);
  expect(await getLicenseStatus(db)).toMatchObject({ valid: true });
  fetchMock.mockResolvedValueOnce(reply(401, {}));
  expect(await refreshLicense(db)).toBe(true);
  expect(await getLicenseStatus(db)).toMatchObject({ valid: false, message: 'License suspended' });
  fetchMock.mockResolvedValueOnce(reply(200, { license_expires_at: null, is_suspended: false }));
  await refreshLicense(db);
  expect(await getLicenseStatus(db)).toMatchObject({ valid: true });
});

test('the server address must be HTTPS', () => {
  expect(cleanServerUrl(' https://a.lk// ')).toBe('https://a.lk');
  expect(() => cleanServerUrl('http://a.lk')).toThrow('https://');
});
