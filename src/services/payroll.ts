import type { Database } from '@/db/database';
import type { SqlDriver } from '@/db/types';
import { logAction } from './audit';
import { formatQuantity } from './numbers';
import { can, type Actor } from './permissions';
import { parseCsv } from './productImport';
import type { Table } from './reports';
import { isDay, toMoney } from './settlement';
import { excelDay, excelTime, isOldExcel, readXlsx } from './xlsx';

/*
 * The desktop's rules. Only exceptions are written down: leave, half days, late days and overtime. A day without a
 * record is a normal paid day. Payroll stays on this phone and is never synced.
 */
/** Full days of leave that are paid each month. Later ones are deducted. */
export const FREE_LEAVE_DAYS = 4;
export const HOURS_PER_DAY = 9;
export const OVERTIME_RATE = 1.5;
/** Overtime on a Saturday starts here. A Sunday is overtime for a whole day. */
const SATURDAY_OVERTIME_FROM = '13:00';
/** For imported times. */
const LATE_AFTER = '09:15';
const HALF_DAY_UNDER_MINUTES = 240;

const requirePayroll = (actor: Actor) => { if (!can(actor, 'can_manage_payroll')) throw new Error('You are not allowed to manage payroll.'); };

export interface EmployeeInput {
  employee_code: string; full_name: string; contact_number: string; department: string; designation: string; date_of_joining: string;
  basic_salary: number; allowances: number; bank_name: string; bank_account_number: string; bank_account_name: string; notes: string;
}
export interface Employee extends EmployeeInput { id: number; is_active: number }

const EMPLOYEE = `
  SELECT id, employee_code, full_name, COALESCE(contact_number, '') AS contact_number, COALESCE(department, '') AS department, COALESCE(designation, '') AS designation,
    COALESCE(date_of_joining, '') AS date_of_joining, basic_salary, allowances, COALESCE(bank_name, '') AS bank_name,
    COALESCE(bank_account_number, '') AS bank_account_number, COALESCE(bank_account_name, '') AS bank_account_name, COALESCE(notes, '') AS notes, is_active
  FROM employees`;
export const listEmployees = (db: Pick<SqlDriver, 'all'>, onlyActive = false) =>
  db.all<Employee>(`${EMPLOYEE} ${onlyActive ? 'WHERE is_active = 1' : ''} ORDER BY is_active DESC, full_name COLLATE NOCASE, id`);
export const getEmployee = (db: Pick<SqlDriver, 'get'>, id: number) => db.get<Employee>(`${EMPLOYEE} WHERE id = ?`, [id]);

export async function saveEmployee(db: Database, actor: Actor, input: EmployeeInput, id?: number): Promise<number> {
  requirePayroll(actor);
  const trimmed = Object.fromEntries(Object.entries(input).map(([key, value]) => [key, typeof value === 'string' ? value.trim() : value])) as unknown as EmployeeInput;
  const { employee_code: code, full_name: name, contact_number, department, designation, date_of_joining, basic_salary, allowances, bank_name, bank_account_number, bank_account_name, notes } = trimmed;
  if (!code) throw new Error('Enter the employee code.');
  if (!name) throw new Error('Enter the full name.');
  if (date_of_joining && !isDay(date_of_joining)) throw new Error('Enter the joining date as YYYY-MM-DD.');
  if (!(basic_salary >= 0 && allowances >= 0)) throw new Error('Enter a valid salary.');
  return db.write(async (tx) => {
    // The import finds people by code and does not look at capital letters
    if (await tx.get('SELECT 1 AS found FROM employees WHERE employee_code = ? COLLATE NOCASE AND id != ?', [code, id ?? 0])) throw new Error(`Employee code "${code}" is already used.`);
    const values = [code, name, contact_number, department, designation, date_of_joining, basic_salary, allowances, bank_name, bank_account_number, bank_account_name, notes];
    let saved = id;
    if (id) {
      await tx.run(
        `UPDATE employees SET employee_code = ?, full_name = ?, contact_number = ?, department = ?, designation = ?, date_of_joining = ?, basic_salary = ?,
           allowances = ?, bank_name = ?, bank_account_number = ?, bank_account_name = ?, notes = ? WHERE id = ?`, [...values, id]);
    } else {
      saved = (await tx.run(
        `INSERT INTO employees (employee_code, full_name, contact_number, department, designation, date_of_joining, basic_salary, allowances, bank_name,
           bank_account_number, bank_account_name, notes) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, values)).lastInsertRowId;
    }
    await logAction(tx, actor, id ? 'EMPLOYEE_EDIT' : 'EMPLOYEE_ADD', { type: 'employee', id: saved, details: `${name} (${code})` });
    return saved!;
  });
}

/** Someone who left is turned off, so old salaries are kept. */
export async function setEmployeeActive(db: Database, actor: Actor, id: number, active: boolean): Promise<void> {
  requirePayroll(actor);
  await db.write(async (tx) => {
    const employee = await getEmployee(tx, id);
    if (!employee) throw new Error('This employee no longer exists.');
    await tx.run('UPDATE employees SET is_active = ? WHERE id = ?', [active ? 1 : 0, id]);
    await logAction(tx, actor, active ? 'EMPLOYEE_ENABLE' : 'EMPLOYEE_DISABLE', { type: 'employee', id, details: employee.full_name });
  });
}

// ── Attendance ──

export type AttendanceStatus = 'present' | 'absent' | 'late' | 'half_day';
export interface Attendance { employee_id: number; attendance_date: string; time_in: string; time_out: string; status: AttendanceStatus; ot_hours: number }

export const thisMonth = (today: string) => today.slice(0, 7);
export const isMonth = (month: string) => isDay(`${month}-01`);
export function moveMonth(month: string, by: number): string {
  const [year, m] = month.split('-').map(Number);
  return new Date(Date.UTC(year, m - 1 + by, 1)).toISOString().slice(0, 7);
}
export const daysIn = (month: string) => { const [year, m] = month.split('-').map(Number); return new Date(Date.UTC(year, m, 0)).getUTCDate(); };
/** Monday is 0. */
export const weekday = (day: string) => (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7;

export const listAttendance = (db: Pick<SqlDriver, 'all'>, month: string, employeeId?: number) => db.all<Attendance>(
  `SELECT employee_id, attendance_date, COALESCE(time_in, '') AS time_in, COALESCE(time_out, '') AS time_out, status, ot_hours FROM attendance_records
   WHERE substr(attendance_date, 1, 7) = ?1 AND (?2 IS NULL OR employee_id = ?2) ORDER BY attendance_date`, [month, employeeId ?? null]);

const minutes = (time: string) => { const [h, m] = time.split(':').map(Number); return h * 60 + m; };

/** Hours typed on the calendar count first. Otherwise the times of a weekend day decide. */
export function overtimeHours(r: Pick<Attendance, 'attendance_date' | 'time_in' | 'time_out' | 'ot_hours'>): number {
  if (r.ot_hours > 0) return r.ot_hours;
  if (!r.time_in) return 0;
  const day = weekday(r.attendance_date);
  if (day === 6) return HOURS_PER_DAY;
  if (day !== 5 || !r.time_out) return 0;
  return Math.max(minutes(r.time_out) - Math.max(minutes(r.time_in), minutes(SATURDAY_OVERTIME_FROM)), 0) / 60;
}

export interface MonthCounts { leave: number; paidLeave: number; unpaidLeave: number; half: number; late: number; overtime: number }
export function countMonth(records: Pick<Attendance, 'attendance_date' | 'time_in' | 'time_out' | 'ot_hours' | 'status'>[]): MonthCounts {
  const of = (status: AttendanceStatus) => records.filter((r) => r.status === status).length;
  const leave = of('absent');
  return {
    leave, paidLeave: Math.min(leave, FREE_LEAVE_DAYS), unpaidLeave: Math.max(leave - FREE_LEAVE_DAYS, 0), half: of('half_day'), late: of('late'),
    overtime: records.reduce((sum, r) => sum + overtimeHours(r), 0),
  };
}

/** What the month's records do to a salary. Allowances are never reduced, and a late day costs nothing. */
export function salaryEffect(basic: number, month: string, counts: MonthCounts) {
  const perDay = basic / daysIn(month);
  return { deduction: toMoney((counts.unpaidLeave + counts.half * 0.5) * perDay), overtimePay: toMoney((counts.overtime * perDay * OVERTIME_RATE) / HOURS_PER_DAY) };
}

/** What is ticked for a day on the calendar. */
export type DayMark = { state: 'absent' | 'half_day' | 'late' } | { state: 'ot'; hours: number };
export function markOf(r: Attendance): DayMark | null {
  if (r.status !== 'present') return { state: r.status };
  const hours = overtimeHours(r);
  return hours > 0 ? { state: 'ot', hours } : null;
}
const sameMark = (a: DayMark | null, b: DayMark | null) => a?.state === b?.state && (a?.state === 'ot' ? a.hours : 0) === (b?.state === 'ot' ? b.hours : 0);

/** Saves one person's month as it is ticked. Days that did not change keep their imported times. */
export async function saveMonth(db: Database, actor: Actor, employeeId: number, month: string, marks: Record<string, DayMark>): Promise<void> {
  requirePayroll(actor);
  await db.write(async (tx) => {
    const employee = await getEmployee(tx, employeeId);
    if (!employee) throw new Error('This employee no longer exists.');
    const saved = new Map((await listAttendance(tx, month, employeeId)).map((r) => [r.attendance_date, r]));
    for (const day of new Set([...saved.keys(), ...Object.keys(marks)])) {
      if (!isDay(day) || !day.startsWith(`${month}-`)) throw new Error('A day is not in this month.');
      const old = saved.get(day);
      const mark = marks[day] ?? null;
      if (old && sameMark(markOf(old), mark)) continue;
      if (mark?.state === 'ot' && !(mark.hours > 0 && mark.hours <= 24)) throw new Error('Enter overtime between 0 and 24 hours.');
      if (mark) {
        await putAttendance(tx, {
          employee_id: employeeId, attendance_date: day, time_in: '', time_out: '', status: mark.state === 'ot' ? 'present' : mark.state, ot_hours: mark.state === 'ot' ? mark.hours : 0,
        }, 'manual');
      } else await tx.run('DELETE FROM attendance_records WHERE employee_id = ? AND attendance_date = ?', [employeeId, day]);
    }
    await logAction(tx, actor, 'ATTENDANCE_EDIT', { type: 'employee', id: employeeId, details: `${employee.full_name}, ${month}` });
  });
}

const putAttendance = (tx: SqlDriver, r: Attendance, source: 'manual' | 'import') => tx.run(
  `INSERT INTO attendance_records (employee_id, attendance_date, time_in, time_out, status, source, ot_hours) VALUES (?, ?, ?, ?, ?, ?, ?)
   ON CONFLICT(employee_id, attendance_date) DO UPDATE SET time_in = excluded.time_in, time_out = excluded.time_out, status = excluded.status,
     source = excluded.source, ot_hours = excluded.ot_hours, notes = ''`,
  [r.employee_id, r.attendance_date, r.time_in, r.time_out, r.status, source, r.ot_hours]);

export const ATTENDANCE_COLUMNS = ['employee_code', 'date', 'time_in', 'time_out'];

/** '9:05 AM' or '09:05:00' as '09:05'. Empty when there is no time. */
function readTime(text: string): string {
  if (!text) return '';
  const match = /^(\d{1,2}):(\d{2})(?::\d{2})?\s*([ap]m)?$/i.exec(text);
  let hour = Number(match?.[1]);
  const half = match?.[3]?.toLowerCase();
  if (!match || Number(match[2]) > 59 || hour > (half ? 12 : 23) || (half && hour < 1)) throw new Error(`"${text}" is not a time such as 09:05.`);
  if (half) hour = (hour % 12) + (half === 'pm' ? 12 : 0);
  return `${String(hour).padStart(2, '0')}:${match[2]}`;
}

/** Day first, as in Sri Lanka. Month first only when nothing else is possible. */
function readDay(text: string): string {
  const part = text.slice(0, 10);
  if (isDay(part)) return part;
  const match = /^(\d{1,2})([/-])(\d{1,2})\2(\d{4})$/.exec(part.trim());
  const join = (day: string, month: string) => `${match![4]}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
  const found = match && [join(match[1], match[3]), ...(match[2] === '/' ? [join(match[3], match[1])] : [])].find(isDay);
  if (!found) throw new Error(text ? `"${text}" is not a date such as 2027-01-31.` : 'Enter the date.');
  return found;
}

function statusOf(timeIn: string, timeOut: string): AttendanceStatus {
  if (!timeIn) return 'absent';
  const worked = timeOut ? minutes(timeOut) - minutes(timeIn) : 0;
  if (worked > 0 && worked < HALF_DAY_UNDER_MINUTES) return 'half_day';
  return timeIn > LATE_AFTER ? 'late' : 'present';
}

/** An Excel file as lines of text, like those of a CSV file. Excel keeps dates and times as numbers. */
function readLines(bytes: Uint8Array): { line: number; cells: string[] }[] {
  if (isOldExcel(bytes)) throw new Error('This is an old Excel file (.xls). In Excel, save it as .xlsx or CSV.');
  const { rows, from1904 } = readXlsx(bytes);
  const names = Array.from(rows[0]?.cells ?? [], (c) => c?.text.toLowerCase() ?? '');
  return rows.map(({ line, cells }, at) => ({
    line, cells: Array.from(cells, (cell, i) => {
      if (!cell) return '';
      if (!at || !cell.isNumber) return cell.text;
      if (names[i] === 'date') return excelDay(Number(cell.text), from1904);
      return /^time/.test(names[i] ?? '') ? excelTime(Number(cell.text)) : cell.text;
    }),
  }));
}

/** Checks a sheet (the text of a CSV file, or an Excel file) without saving it. A row without a time in is a day of leave. */
export async function readAttendance(db: Database, file: string | Uint8Array): Promise<{ rows: Attendance[]; errors: string[] }> {
  const [header, ...lines] = typeof file === 'string' ? parseCsv(file) : readLines(file);
  const columns = (header?.cells ?? []).map((h) => h.toLowerCase().replace(/[ /]/g, '_')).map((h) => (h === 'code' ? 'employee_code' : h));
  if (!columns.includes('employee_code') || !columns.includes('date')) throw new Error('The first row must have the columns "employee_code" and "date".');
  // Without this column every row would become leave
  if (!columns.includes('time_in')) throw new Error('The first row must have the column "time_in".');
  const people = new Map((await listEmployees(db, true)).map((e) => [e.employee_code.toLowerCase(), e.id]));
  const rows: Attendance[] = [];
  const errors: string[] = [];
  for (const { line, cells } of lines) {
    const cell = (column: string) => cells[columns.indexOf(column)] ?? '';
    try {
      const code = cell('employee_code').replace(/^(\d+)\.0$/, '$1'); // Excel turns 1001 into 1001.0
      const id = people.get(code.toLowerCase());
      if (!id) throw new Error(code ? `No active employee has the code "${code}".` : 'Enter the employee code.');
      const [time_in, time_out] = [readTime(cell('time_in')), readTime(cell('time_out'))];
      rows.push({ employee_id: id, attendance_date: readDay(cell('date')), time_in, time_out, status: statusOf(time_in, time_out), ot_hours: 0 });
    } catch (e) {
      errors.push(`Line ${line}: ${(e as Error).message}`);
    }
  }
  return { rows, errors };
}

export async function importAttendance(db: Database, actor: Actor, rows: Attendance[]): Promise<void> {
  requirePayroll(actor);
  if (!rows.length) throw new Error('There is nothing to import.');
  await db.write(async (tx) => {
    for (const row of rows) await putAttendance(tx, row, 'import');
    await logAction(tx, actor, 'ATTENDANCE_IMPORT', { type: 'attendance', details: `${rows.length} row(s)` });
  });
}

// ── Salaries of a month ──

export interface SalaryItem {
  employee_id: number; full_name: string; employee_code: string; designation: string; basic_salary: number; allowances: number;
  attendance_deduction: number; manual_deduction: number;
  /** Net pay typed by hand. Nothing is calculated then. */
  manual_override_amount: number | null;
  ot_pay: number; net_pay: number; calculation_notes: string; deduction_notes: string;
}
export interface PayrollRun { id: number; period_month: string; status: 'draft' | 'finalized'; total_payout: number; finalized_at: string | null }

export const netPay = (i: Omit<SalaryItem, 'net_pay'>) => toMoney(i.manual_override_amount
  ?? Math.max(i.basic_salary + i.allowances + i.ot_pay - i.attendance_deduction - i.manual_deduction, 0));

/** Works out everyone again from the calendar. What was typed by hand in `before` is kept. */
export async function calculateSalaries(db: Pick<SqlDriver, 'all'>, month: string, before: SalaryItem[] = []): Promise<SalaryItem[]> {
  const [employees, attendance] = [await listEmployees(db), await listAttendance(db, month)];
  return employees.filter((e) => e.is_active || before.some((i) => i.employee_id === e.id)).map((e) => {
    const c = countMonth(attendance.filter((r) => r.employee_id === e.id));
    const { deduction, overtimePay } = salaryEffect(e.basic_salary, month, c);
    const old = before.find((i) => i.employee_id === e.id);
    const item = {
      employee_id: e.id, full_name: e.full_name, employee_code: e.employee_code, designation: e.designation, basic_salary: e.basic_salary, allowances: e.allowances,
      attendance_deduction: deduction, ot_pay: overtimePay, manual_deduction: old?.manual_deduction ?? 0,
      manual_override_amount: old?.manual_override_amount ?? null, deduction_notes: old?.deduction_notes ?? '',
      calculation_notes: `${c.leave} leave (${c.paidLeave} paid, ${c.unpaidLeave} unpaid), ${c.half} half-day, ${c.late} late (not deducted), ${daysIn(month)}-day month${
        c.overtime ? `, ${formatQuantity(c.overtime)} OT hrs` : ''}`,
    };
    return { ...item, net_pay: netPay(item) };
  }).sort((a, b) => a.full_name.localeCompare(b.full_name));
}

/** The saved salaries of a month, or a first calculation when nothing is saved. */
export async function getSalaries(db: Database, month: string): Promise<{ run: PayrollRun | null; items: SalaryItem[] }> {
  if (!isMonth(month)) throw new Error('Choose a month.');
  const run = await db.get<PayrollRun>('SELECT id, period_month, status, total_payout, finalized_at FROM payroll_runs WHERE period_month = ?', [month]);
  if (!run) return { run: null, items: await calculateSalaries(db, month) };
  const items = await db.all<SalaryItem>(
    `SELECT i.employee_id, e.full_name, e.employee_code, COALESCE(e.designation, '') AS designation, i.basic_salary, i.allowances, i.attendance_deduction,
       i.manual_deduction, i.manual_override_amount, i.ot_pay, i.net_pay, COALESCE(i.calculation_notes, '') AS calculation_notes, COALESCE(i.deduction_notes, '') AS deduction_notes
     FROM payroll_items i JOIN employees e ON e.id = i.employee_id WHERE i.payroll_run_id = ? ORDER BY e.full_name COLLATE NOCASE`, [run.id]);
  return { run, items };
}

/** Saves the month as a draft, or for good with `finalize`. After that it never changes. */
export async function saveSalaries(db: Database, actor: Actor, month: string, items: SalaryItem[], finalize = false): Promise<void> {
  requirePayroll(actor);
  if (!isMonth(month)) throw new Error('Choose a month.');
  if (!items.length) throw new Error('Add an employee first.');
  for (const i of items) {
    if (!(i.manual_deduction >= 0) || (i.manual_override_amount !== null && !(i.manual_override_amount >= 0))) throw new Error(`${i.full_name}: enter valid amounts.`);
  }
  await db.write(async (tx) => {
    const old = await tx.get<{ id: number; status: string }>('SELECT id, status FROM payroll_runs WHERE period_month = ?', [month]);
    if (old?.status === 'finalized') throw new Error(`The salaries of ${month} are final and cannot be changed.`);
    const id = old?.id ?? (await tx.run('INSERT INTO payroll_runs (period_month) VALUES (?)', [month])).lastInsertRowId;
    await tx.run('DELETE FROM payroll_items WHERE payroll_run_id = ?', [id]);
    for (const i of items) {
      await tx.run(
        `INSERT INTO payroll_items (payroll_run_id, employee_id, basic_salary, allowances, attendance_deduction, manual_deduction, manual_override_amount, ot_pay,
           net_pay, calculation_notes, deduction_notes) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [id, i.employee_id, i.basic_salary, i.allowances, i.attendance_deduction, i.manual_deduction, i.manual_override_amount, i.ot_pay, netPay(i), i.calculation_notes, i.deduction_notes.trim()]);
    }
    const total = toMoney(items.reduce((sum, i) => sum + netPay(i), 0));
    await tx.run(`UPDATE payroll_runs SET total_payout = ?${finalize ? ", status = 'finalized', finalized_at = datetime('now', 'localtime')" : ''} WHERE id = ?`, [total, id]);
    await logAction(tx, actor, finalize ? 'PAYROLL_FINAL' : 'PAYROLL_DRAFT', { type: 'payroll', id: month, details: `${items.length} employee(s)` });
  });
}

export const listRuns = (db: Database) =>
  db.all<PayrollRun>('SELECT id, period_month, status, total_payout, finalized_at FROM payroll_runs ORDER BY period_month DESC');

/** The month as a list, to print or share. */
export function salaryTable(items: SalaryItem[]): Table[] {
  const sum = (pick: (i: SalaryItem) => number) => toMoney(items.reduce((total, i) => total + pick(i), 0));
  const money = (label: string) => ({ label, kind: 'money' as const });
  return [{
    title: 'Salaries', columns: [{ label: 'Employee', kind: 'text' }, money('Basic'), money('Allowances'), money('Overtime'), money('Leave deduction'), money('Other deduction'), money('Net pay')],
    rows: items.map((i) => [`${i.full_name} (${i.employee_code})`, i.basic_salary, i.allowances, i.ot_pay, i.attendance_deduction, i.manual_deduction, i.net_pay]),
    total: ['Total', sum((i) => i.basic_salary), sum((i) => i.allowances), sum((i) => i.ot_pay), sum((i) => i.attendance_deduction), sum((i) => i.manual_deduction), sum((i) => i.net_pay)],
  }];
}
