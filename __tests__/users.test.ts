import type { Database } from '@/db/database';
import { hashPassword, verifyPassword } from '@/services/passwords';
import { can, defaultPermissions, type Actor } from '@/services/permissions';
import {
  changeOwnPassword, hasUsers, listUsers, login, saveUser, setUpShop, setUserActive, type UserInput,
} from '@/services/users';
import { createTestDb } from './testDb';

const shop = { shopName: 'Test Shop', restaurant: true, currencySymbol: 'Rs.', currencyCode: 'lkr', username: 'owner', password: 'secret1' };
const newUser = (over: Partial<UserInput> = {}): UserInput => ({
  username: 'kasun', full_name: 'Kasun', email: '', role: 'cashier',
  permissions: defaultPermissions(over.role ?? 'cashier'), password: 'cash123', ...over,
});

let db: Database;
let owner: Actor;
beforeEach(async () => {
  db = await createTestDb();
  await setUpShop(db, shop);
  owner = (await login(db, 'owner', 'secret1'))!;
});

test('hashes are salted and verify correctly', async () => {
  const [a, b] = await Promise.all([hashPassword('secret1'), hashPassword('secret1')]);
  expect(a).not.toBe(b);
  expect(await verifyPassword('secret1', a)).toBe(true);
  expect(await verifyPassword('secret2', a)).toBe(false);
  expect(await verifyPassword('x', 'not-a-hash')).toBe(false);
});

test('setup creates one admin and cannot run twice', async () => {
  expect(await hasUsers(db)).toBe(true);
  expect(owner.role).toBe('admin');
  expect(await db.get("SELECT value FROM app_settings WHERE key = 'currency_code'")).toEqual({ value: 'LKR' });
  await expect(setUpShop(db, shop)).rejects.toThrow('already set up');
});

test('login ignores username case and rejects wrong or disabled logins', async () => {
  expect(await login(db, ' OWNER ', 'secret1')).not.toBeNull();
  expect(await login(db, 'owner', 'Secret1')).toBeNull();
  const id = await saveUser(db, owner, newUser());
  expect(await login(db, 'kasun', 'cash123')).not.toBeNull();
  await setUserActive(db, owner, id, false);
  expect(await login(db, 'kasun', 'cash123')).toBeNull();
});

test('saves edited permissions and keeps the password when left empty', async () => {
  const permissions = { ...defaultPermissions('cashier'), can_view_reports: true, can_access_credit: false };
  const id = await saveUser(db, owner, newUser());
  await saveUser(db, owner, newUser({ permissions, password: '' }), id);
  const actor = await login(db, 'kasun', 'cash123');
  expect(can(actor, 'can_view_reports')).toBe(true);
  expect(can(actor, 'can_access_credit')).toBe(false);
});

test('rejects bad input', async () => {
  await expect(saveUser(db, owner, newUser({ username: 'Owner' }))).rejects.toThrow('already taken');
  await expect(saveUser(db, owner, newUser({ password: '123' }))).rejects.toThrow('at least 6');
  await expect(saveUser(db, owner, newUser({ email: 'bad' }))).rejects.toThrow('valid email');
});

test('the shop always keeps an active admin', async () => {
  await expect(setUserActive(db, owner, owner.id, false)).rejects.toThrow('your own account');
  const demoted = newUser({ username: 'owner', role: 'manager', password: '' });
  await expect(saveUser(db, owner, demoted, owner.id)).rejects.toThrow('at least one active admin');
  await saveUser(db, owner, newUser({ username: 'second', role: 'admin' }));
  await expect(saveUser(db, owner, demoted, owner.id)).resolves.toBe(owner.id);
});

test('a non-admin user manager cannot gain more access', async () => {
  const permissions = { ...defaultPermissions('manager'), can_manage_users: true };
  const id = await saveUser(db, owner, newUser({ username: 'mgr', role: 'manager', permissions }));
  const manager = (await login(db, 'mgr', 'cash123'))!;
  await expect(saveUser(db, manager, newUser({ role: 'admin' }))).rejects.toThrow('Only an admin');
  await expect(saveUser(db, manager, newUser({ username: 'mgr' }), id)).rejects.toThrow('your own account');
  await expect(saveUser(db, manager, newUser({ username: 'owner' }), owner.id)).rejects.toThrow('admin account');
  await expect(setUserActive(db, manager, owner.id, false)).rejects.toThrow('admin account');
  const bank = { ...defaultPermissions('cashier'), can_manage_bank: true };
  await expect(saveUser(db, manager, newUser({ permissions: bank }))).rejects.toThrow('that you have yourself');
  await expect(saveUser(db, manager, newUser())).resolves.toBeGreaterThan(0);
  const cashier = (await login(db, 'kasun', 'cash123'))!;
  await expect(saveUser(db, cashier, newUser({ username: 'x' }))).rejects.toThrow('permission');
});

test('changing your own password needs the current one', async () => {
  await expect(changeOwnPassword(db, owner, 'wrong', 'newpass1')).rejects.toThrow('current password');
  await changeOwnPassword(db, owner, 'secret1', 'newpass1');
  expect(await login(db, 'owner', 'secret1')).toBeNull();
  expect(await login(db, 'owner', 'newpass1')).not.toBeNull();
  expect((await listUsers(db))[0]).not.toHaveProperty('password');
});
