import { randomUUID } from 'expo-crypto';
import { MIN_PASSWORD_LENGTH } from '@/config/app';
import type { Database } from '@/db/database';
import type { SqlDriver } from '@/db/types';
import { logAction } from './audit';
import { hashPassword, verifyPassword } from './passwords';
import {
  can, defaultPermissions, PERMISSION_KEYS, type Actor, type PermissionKey, type Permissions, type Role,
} from './permissions';
import { utcNow } from './time';

export interface User {
  id: number;
  username: string;
  full_name: string | null;
  email: string | null;
  role: Role;
  is_active: number;
  last_login: string | null;
}

export interface UserInput {
  username: string;
  full_name: string;
  email: string;
  role: Role;
  permissions: Permissions;
  /** Required for a new user. Leave empty when editing to keep the current password. */
  password: string;
}

const COLUMNS = 'id, username, full_name, email, role, is_active, last_login';

export const listUsers = (db: Database) =>
  db.all<User>(`SELECT ${COLUMNS} FROM users WHERE deleted = 0 ORDER BY is_active DESC, username COLLATE NOCASE`);

export const getUser = (db: Database, id: number) =>
  db.get<User>(`SELECT ${COLUMNS} FROM users WHERE id = ? AND deleted = 0`, [id]);

export const hasUsers = async (db: Database) => !!(await db.get('SELECT 1 AS found FROM users LIMIT 1'));

/** Missing entries use the role's defaults, so a permission added in an update still works. */
export async function getPermissions(db: Pick<SqlDriver, 'all'>, userId: number, role: Role): Promise<Permissions> {
  const rows = await db.all<{ permission_key: string; is_granted: number }>(
    'SELECT permission_key, is_granted FROM user_permissions WHERE user_id = ?', [userId],
  );
  const saved = new Map(rows.map((r) => [r.permission_key, !!r.is_granted]));
  const defaults = defaultPermissions(role);
  return Object.fromEntries(PERMISSION_KEYS.map((k) => [k, saved.get(k) ?? defaults[k]])) as Permissions;
}

/** Returns the signed-in user, or null when the username or password is wrong or the user is disabled. */
export async function login(db: Database, username: string, password: string): Promise<Actor | null> {
  const actor = await checkLogin(db, username, password);
  if (!actor) {
    await logAction(db, { id: null, username: username.trim() }, 'LOGIN_FAILED');
    return null;
  }
  await db.write(async (tx) => {
    await tx.run("UPDATE users SET last_login = datetime('now','localtime') WHERE id = ?", [actor.id]);
    await logAction(tx, actor, 'LOGIN', { type: 'user', id: actor.id });
  });
  return actor;
}

async function checkLogin(db: Database, username: string, password: string): Promise<Actor | null> {
  const row = await db.get<{ id: number; username: string; password: string; role: Role }>(
    `SELECT id, username, password, role FROM users
     WHERE username = ? COLLATE NOCASE AND is_active = 1 AND deleted = 0`,
    [username.trim()],
  );
  if (!row || !(await verifyPassword(password, row.password))) return null;
  return { id: row.id, username: row.username, role: row.role, permissions: await getPermissions(db, row.id, row.role) };
}

const MAX_WRONG = 5;
const LOCK_MS = 30_000;
let wrong = 0;
let lockedUntil = 0;

/** Someone else allows one thing the signed-in person may not do. Every try is written to the audit log. */
export async function approve(db: Database, username: string, password: string, permission: PermissionKey, reason: string): Promise<Actor> {
  if (!username.trim() || !password) throw new Error('Enter both username and password.');
  const wait = Math.ceil((lockedUntil - Date.now()) / 1000);
  if (wait > 0) throw new Error(`Too many wrong tries. Wait ${wait} seconds.`);
  const actor = await checkLogin(db, username, password);
  const allowed = !!actor && can(actor, permission);
  await logAction(db, actor ?? { id: null, username: username.trim() }, allowed ? 'manager_override_approved' : 'manager_override_denied', {
    type: 'permission', id: permission, details: `${reason}${allowed ? '' : actor ? ': not allowed to approve this' : ': wrong password'}`,
  });
  if (!actor) {
    wrong += 1;
    if (wrong % MAX_WRONG === 0) lockedUntil = Date.now() + LOCK_MS;
    throw new Error('Invalid username or password.');
  }
  wrong = 0;
  if (!allowed) throw new Error(`${actor.username} is not allowed to approve this.`);
  return actor;
}

/** For a forgotten password, after the shop's license account was checked online. */
export async function resetPassword(db: Database, username: string, password: string): Promise<void> {
  checkPassword(password);
  const hash = await hashPassword(password);
  await db.write(async (tx) => {
    const user = await tx.get<{ id: number; username: string; is_active: number }>(
      'SELECT id, username, is_active FROM users WHERE username = ? COLLATE NOCASE AND deleted = 0', [username.trim()]);
    if (!user) throw new Error('There is no user with this username.');
    if (!user.is_active) throw new Error('This user is turned off. Sign in as an admin to turn it on.');
    await tx.run('UPDATE users SET password = ?, updated_at = ? WHERE id = ?', [hash, utcNow(), user.id]);
    await logAction(tx, { id: null, username: 'license owner' }, 'PASSWORD_RESET', { type: 'user', id: user.id, details: user.username });
  });
}

/** First run only: creates the owner's login and the shop details together. */
export async function setUpShop(
  db: Database,
  input: {
    shopName: string; restaurant: boolean; currencySymbol: string; currencyCode: string;
    username: string; password: string;
  },
): Promise<void> {
  const username = checkUsername(input.username);
  checkPassword(input.password);
  if (!input.shopName.trim()) throw new Error('Enter the shop name.');
  if (!input.currencySymbol.trim()) throw new Error('Enter the currency symbol.');
  const hash = await hashPassword(input.password);
  await db.write(async (tx) => {
    if (await tx.get('SELECT 1 AS found FROM users LIMIT 1')) throw new Error('This phone is already set up.');
    const id = await insertUser(tx, {
      username, full_name: 'Owner', email: '', role: 'admin', permissions: defaultPermissions('admin'),
    }, hash);
    const settings = {
      bill_name: input.shopName.trim(),
      currency_symbol: input.currencySymbol.trim(),
      currency_code: input.currencyCode.trim().toUpperCase(),
      restaurant_mode: input.restaurant ? '1' : '0',
    };
    for (const [key, value] of Object.entries(settings)) {
      await tx.run('INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?)', [key, value]);
    }
    await logAction(tx, { id, username }, 'SETUP', { type: 'user', id });
  });
}

/** Adds a user, or updates one when `id` is given. */
export async function saveUser(db: Database, actor: Actor, input: UserInput, id?: number): Promise<number> {
  requireManageUsers(actor);
  const username = checkUsername(input.username);
  const email = input.email.trim();
  if (!input.full_name.trim()) throw new Error('Enter the full name.');
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Enter a valid email address.');
  if (!id || input.password) checkPassword(input.password);
  if (actor.role !== 'admin') {
    if (input.role === 'admin') throw new Error('Only an admin can create another admin.');
    if (id === actor.id) throw new Error('Ask an admin to change your own account.');
    const extra = PERMISSION_KEYS.some((k) => input.permissions[k] && !actor.permissions[k]);
    if (extra) throw new Error('You can only give permissions that you have yourself.');
  }
  const hash = input.password ? await hashPassword(input.password) : null;
  const data = { ...input, username, email, full_name: input.full_name.trim() };

  return db.write(async (tx) => {
    const duplicate = await tx.get(
      'SELECT 1 AS found FROM users WHERE username = ? COLLATE NOCASE AND id != ?', [username, id ?? 0],
    );
    if (duplicate) throw new Error('That username is already taken.');

    if (!id) {
      const newId = await insertUser(tx, data, hash!);
      await logAction(tx, actor, 'USER_ADD', { type: 'user', id: newId, details: `${username} (${data.role})` });
      return newId;
    }
    const before = await editableUser(tx, actor, id);
    if (before.role === 'admin' && data.role !== 'admin') await requireAnotherAdmin(tx, id);
    await tx.run(
      'UPDATE users SET username = ?, full_name = ?, email = ?, role = ?, updated_at = ? WHERE id = ?',
      [username, data.full_name, email, data.role, utcNow(), id],
    );
    if (hash) await tx.run('UPDATE users SET password = ? WHERE id = ?', [hash, id]);
    await savePermissions(tx, id, data.permissions);
    const details = `${username} (${data.role})${hash ? ', password reset' : ''}`;
    await logAction(tx, actor, 'USER_EDIT', { type: 'user', id, details });
    return id;
  });
}

export async function setUserActive(db: Database, actor: Actor, id: number, active: boolean): Promise<void> {
  requireManageUsers(actor);
  if (id === actor.id) throw new Error('You cannot disable your own account.');
  await db.write(async (tx) => {
    const user = await editableUser(tx, actor, id);
    if (!active && user.role === 'admin') await requireAnotherAdmin(tx, id);
    await tx.run('UPDATE users SET is_active = ?, updated_at = ? WHERE id = ?', [active ? 1 : 0, utcNow(), id]);
    await logAction(tx, actor, active ? 'USER_ENABLE' : 'USER_DISABLE', {
      type: 'user', id, details: user.username,
    });
  });
}

export async function changeOwnPassword(db: Database, actor: Actor, current: string, next: string): Promise<void> {
  checkPassword(next);
  const row = await db.get<{ password: string }>('SELECT password FROM users WHERE id = ?', [actor.id]);
  if (!row || !(await verifyPassword(current, row.password))) throw new Error('Your current password is wrong.');
  const hash = await hashPassword(next);
  await db.write(async (tx) => {
    await tx.run('UPDATE users SET password = ?, updated_at = ? WHERE id = ?', [hash, utcNow(), actor.id]);
    await logAction(tx, actor, 'PASSWORD_CHANGE', { type: 'user', id: actor.id });
  });
}

async function insertUser(tx: SqlDriver, user: Omit<UserInput, 'password'>, hash: string): Promise<number> {
  const { lastInsertRowId } = await tx.run(
    'INSERT INTO users (username, password, full_name, email, role, uuid, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [user.username, hash, user.full_name, user.email, user.role, randomUUID(), utcNow()],
  );
  await savePermissions(tx, lastInsertRowId, user.permissions);
  return lastInsertRowId;
}

async function savePermissions(tx: SqlDriver, userId: number, permissions: Permissions) {
  for (const key of PERMISSION_KEYS) {
    await tx.run(
      'INSERT OR REPLACE INTO user_permissions (user_id, permission_key, is_granted) VALUES (?, ?, ?)',
      [userId, key, permissions[key] ? 1 : 0],
    );
  }
}

async function editableUser(tx: SqlDriver, actor: Actor, id: number) {
  const user = await tx.get<{ username: string; role: Role }>(
    'SELECT username, role FROM users WHERE id = ? AND deleted = 0', [id],
  );
  if (!user) throw new Error('This user no longer exists.');
  if (user.role === 'admin' && actor.role !== 'admin') throw new Error('Only an admin can change an admin account.');
  return user;
}

async function requireAnotherAdmin(tx: SqlDriver, id: number) {
  const other = await tx.get(
    "SELECT 1 AS found FROM users WHERE role = 'admin' AND is_active = 1 AND deleted = 0 AND id != ? LIMIT 1", [id],
  );
  if (!other) throw new Error('The shop needs at least one active admin.');
}

function requireManageUsers(actor: Actor) {
  if (!can(actor, 'can_manage_users')) throw new Error('You do not have permission to manage users.');
}

function checkUsername(value: string) {
  const username = value.trim();
  if (!username) throw new Error('Enter a username.');
  if (/\s/.test(username)) throw new Error('The username cannot contain spaces.');
  return username;
}

function checkPassword(value: string) {
  if (value.length < MIN_PASSWORD_LENGTH) {
    throw new Error(`The password must be at least ${MIN_PASSWORD_LENGTH} characters.`);
  }
}
