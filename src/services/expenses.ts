import { randomUUID } from 'expo-crypto';
import type { Database } from '@/db/database';
import type { SqlDriver } from '@/db/types';
import { logAction } from './audit';
import { can, type Actor } from './permissions';
import { isDay, toMoney } from './settlement';
import { addTillEntryIn } from './shifts';
import { utcNow } from './time';

const requireExpenses = (actor: Actor) => { if (!can(actor, 'can_manage_expenses')) throw new Error('You are not allowed to manage expenses.'); };

export interface ExpenseCategory { id: number; name: string }
export const listExpenseCategories = (db: Database) =>
  db.all<ExpenseCategory>('SELECT id, name FROM expense_categories WHERE deleted = 0 ORDER BY name COLLATE NOCASE');

export async function saveExpenseCategory(db: Database, actor: Actor, value: string, id?: number): Promise<void> {
  requireExpenses(actor);
  const name = value.trim();
  if (!name) throw new Error('Enter the category name.');
  await db.write(async (tx) => {
    const same = await tx.get<{ id: number; deleted: number }>(
      'SELECT id, deleted FROM expense_categories WHERE name = ? COLLATE NOCASE AND id != ? ORDER BY deleted LIMIT 1', [name, id ?? 0],
    );
    if (same && !same.deleted) throw new Error('That category already exists.');
    if (same && !id) {
      await tx.run('UPDATE expense_categories SET name = ?, deleted = 0, updated_at = ? WHERE id = ?', [name, utcNow(), same.id]);
      return;
    }
    // Names are unique in the table, also those of deleted categories
    if (same) await tx.run("UPDATE expense_categories SET name = name || ' #' || id, updated_at = ? WHERE id = ?", [utcNow(), same.id]);
    if (id) await tx.run('UPDATE expense_categories SET name = ?, updated_at = ? WHERE id = ?', [name, utcNow(), id]);
    else await tx.run('INSERT INTO expense_categories (name, uuid, updated_at) VALUES (?, ?, ?)', [name, randomUUID(), utcNow()]);
  });
}

export async function deleteExpenseCategory(db: Database, actor: Actor, id: number): Promise<void> {
  requireExpenses(actor);
  await db.write(async (tx) => {
    if (await tx.get(
      `SELECT 1 AS found FROM expenses WHERE category_id = ?1 AND deleted = 0
       UNION ALL SELECT 1 FROM expense_range_plans WHERE category_id = ?1 AND deleted = 0 LIMIT 1`, [id],
    )) throw new Error('This category has expenses, so it cannot be deleted.');
    await tx.run('UPDATE expense_categories SET deleted = 1, updated_at = ? WHERE id = ?', [utcNow(), id]);
  });
}

/** A repeating expense counts only from its own day. */
export const POSTED = "e.deleted = 0 AND (e.plan_uuid IS NULL OR e.expense_date < date('now', 'localtime', '+1 day'))";

export interface Expense {
  id: number; category_id: number | null; category: string; description: string; amount: number; expense_date: string;
  notes: string; user: string; repeats: number;
}
export interface ExpenseFilter { from: string; to: string; search?: string; categoryId?: number | null }

const EXPENSE = `
  SELECT e.id, e.category_id, COALESCE(c.name, 'No category') AS category, e.description, e.amount, date(e.expense_date) AS expense_date,
    COALESCE(e.notes, '') AS notes, COALESCE(NULLIF(u.full_name, ''), u.username, '') AS user, e.plan_uuid IS NOT NULL AS repeats
  FROM expenses e LEFT JOIN expense_categories c ON c.id = e.category_id LEFT JOIN users u ON u.id = e.user_id`;

export async function listExpenses(db: Database, filter: ExpenseFilter, limit = 50): Promise<{ rows: Expense[]; count: number; total: number }> {
  const where = `WHERE ${POSTED} AND e.expense_date >= ?1 AND e.expense_date < date(?2, '+1 day') AND (?3 IS NULL OR e.category_id = ?3)
    AND (e.description LIKE ?4 ESCAPE '\\' OR COALESCE(e.notes, '') LIKE ?4 ESCAPE '\\')`;
  const params = [filter.from, filter.to, filter.categoryId ?? null, `%${(filter.search ?? '').trim().replace(/[\\%_]/g, '\\$&')}%`];
  const [rows, totals] = await Promise.all([
    db.all<Expense>(`${EXPENSE} ${where} ORDER BY e.expense_date DESC, e.id DESC LIMIT ?5`, [...params, limit]),
    db.get<{ count: number; total: number }>(`SELECT COUNT(*) AS count, COALESCE(SUM(e.amount), 0) AS total FROM expenses e ${where}`, params),
  ]);
  return { rows, count: totals!.count, total: toMoney(totals!.total) };
}
export const getExpense = (db: Database, id: number) => db.get<Expense>(`${EXPENSE} WHERE e.id = ? AND e.deleted = 0`, [id]);

export interface ExpenseInput { categoryId: number | null; description: string; amount: number; date: string; notes: string }

function check(input: ExpenseInput) {
  if (!input.description.trim()) throw new Error('Enter what the expense is for.');
  if (!(input.amount > 0)) throw new Error('Enter an amount greater than 0.');
  if (!isDay(input.date)) throw new Error('Enter the date as YYYY-MM-DD.');
}

export async function saveExpense(db: Database, actor: Actor, input: ExpenseInput & { fromDrawer?: boolean }, id?: number): Promise<void> {
  requireExpenses(actor);
  check(input);
  await db.write(async (tx) => {
    const description = input.description.trim();
    const amount = toMoney(input.amount);
    const values = [input.categoryId, description, amount, input.date, input.notes.trim(), utcNow()];
    if (id) {
      await tx.run('UPDATE expenses SET category_id = ?, description = ?, amount = ?, expense_date = ?, notes = ?, updated_at = ? WHERE id = ?', [...values, id]);
    } else {
      await tx.run('INSERT INTO expenses (category_id, description, amount, expense_date, notes, updated_at, user_id, uuid) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [
        ...values, actor.id, randomUUID(),
      ]);
      if (input.fromDrawer) await addTillEntryIn(tx, actor, 'Cash Out', amount, `Expense: ${description}`);
    }
    await logAction(tx, actor, id ? 'EXPENSE_EDIT' : 'EXPENSE_ADD', { type: 'expense', id, details: `${description}: ${amount}` });
  });
}

export async function deleteExpense(db: Database, actor: Actor, id: number): Promise<void> {
  requireExpenses(actor);
  await db.write(async (tx) => {
    const row = await tx.get<{ description: string; amount: number }>('SELECT description, amount FROM expenses WHERE id = ? AND deleted = 0', [id]);
    if (!row) throw new Error('This expense no longer exists.');
    await tx.run('UPDATE expenses SET deleted = 1, updated_at = ? WHERE id = ?', [utcNow(), id]);
    await logAction(tx, actor, 'EXPENSE_DELETE', { type: 'expense', id, details: `${row.description}: ${row.amount}` });
  });
}

export const RANGE_TYPES = [
  { value: 'weekly', label: 'Every week' }, { value: 'monthly', label: 'Every month' }, { value: 'yearly', label: 'Every year' },
  { value: 'custom', label: 'Every day, between dates' },
] as const;
export type RangeType = (typeof RANGE_TYPES)[number]['value'];
export interface PlanInput extends ExpenseInput { range: RangeType; /** Not used for `custom`. */ periods: number; /** Only for `custom`. */ endDate: string }
const MAX_PERIODS = 1000;

/** The day of every payment. The 31st becomes the last day of a shorter month. */
export function planDates({ range, date, periods, endDate }: Pick<PlanInput, 'range' | 'date' | 'periods' | 'endDate'>): string[] {
  const [year, month, day] = date.split('-').map(Number);
  const iso = (y: number, m: number, d: number) => new Date(Date.UTC(y, m, d)).toISOString().slice(0, 10);
  let count = periods;
  if (range === 'custom') {
    if (!isDay(endDate)) throw new Error('Enter the last day as YYYY-MM-DD.');
    count = Math.round((Date.parse(endDate) - Date.parse(date)) / 86_400_000) + 1;
    if (count < 1) throw new Error('The last day is before the first day.');
  }
  if (!Number.isInteger(count) || count < 1) throw new Error('Enter how many times it repeats.');
  if (count > MAX_PERIODS) throw new Error(`It can repeat up to ${MAX_PERIODS} times.`);
  return Array.from({ length: count }, (_, i) => {
    if (range === 'custom') return iso(year, month - 1, day + i);
    if (range === 'weekly') return iso(year, month - 1, day + i * 7);
    const at = month - 1 + i * (range === 'yearly' ? 12 : 1);
    return iso(year, at, Math.min(day, new Date(Date.UTC(year, at + 1, 0)).getUTCDate()));
  });
}

export async function addPlan(db: Database, actor: Actor, input: PlanInput): Promise<void> {
  requireExpenses(actor);
  check(input);
  const dates = planDates(input);
  const purpose = input.description.trim();
  const amount = toMoney(input.amount);
  await db.write(async (tx) => {
    const plan = randomUUID();
    await tx.run(
      `INSERT INTO expense_range_plans (uuid, category_id, purpose, range_type, amount_per_period, start_date, end_date, total_periods, user_id, notes, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [plan, input.categoryId, purpose, input.range, amount, input.date, dates[dates.length - 1], dates.length, actor.id, input.notes.trim(), utcNow()],
    );
    for (const [i, day] of dates.entries()) {
      await tx.run(
        `INSERT INTO expenses (category_id, description, amount, expense_date, user_id, notes, uuid, updated_at, plan_uuid, plan_seq)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, [input.categoryId, purpose, amount, day, actor.id, input.notes.trim(), randomUUID(), utcNow(), plan, i + 1],
      );
    }
    await logAction(tx, actor, 'EXPENSE_PLAN_ADD', { type: 'expense_plan', id: plan, details: `${purpose}: ${amount} x ${dates.length}` });
  });
}

export interface Plan {
  id: number; category: string; purpose: string; range_type: RangeType; amount: number; start_date: string; end_date: string;
  total: number; posted: number; status: 'active' | 'completed' | 'cancelled'; next: string | null;
}
export const listPlans = (db: Database) =>
  db.all<Plan>(
    `SELECT p.id, COALESCE(c.name, 'No category') AS category, p.purpose, p.range_type, p.amount_per_period AS amount, p.start_date, p.end_date,
       p.total_periods AS total, (SELECT COUNT(*) FROM expenses e WHERE e.plan_uuid = p.uuid AND ${POSTED}) AS posted, p.status,
       (SELECT MIN(e.expense_date) FROM expenses e WHERE e.plan_uuid = p.uuid AND e.deleted = 0 AND e.expense_date > date('now', 'localtime')) AS next
     FROM expense_range_plans p LEFT JOIN expense_categories c ON c.id = p.category_id WHERE p.deleted = 0 ORDER BY p.status, p.id DESC`,
  );

/** Stops the payments that are still to come. Past ones stay. */
export async function cancelPlan(db: Database, actor: Actor, id: number): Promise<void> {
  requireExpenses(actor);
  await db.write(async (tx: SqlDriver) => {
    const plan = await tx.get<{ uuid: string; purpose: string }>("SELECT uuid, purpose FROM expense_range_plans WHERE id = ? AND status = 'active'", [id]);
    if (!plan) throw new Error('This repeating expense is already stopped.');
    await tx.run("UPDATE expense_range_plans SET status = 'cancelled', updated_at = ? WHERE id = ?", [utcNow(), id]);
    await tx.run("UPDATE expenses SET deleted = 1, updated_at = ? WHERE plan_uuid = ? AND deleted = 0 AND expense_date > date('now', 'localtime')", [utcNow(), plan.uuid]);
    await logAction(tx, actor, 'EXPENSE_PLAN_CANCEL', { type: 'expense_plan', id, details: plan.purpose });
  });
}
