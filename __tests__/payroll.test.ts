import { strToU8, zipSync } from 'fflate';
import type { Database } from '@/db/database';
import {
  calculateSalaries, countMonth, getSalaries, importAttendance, listAttendance, listEmployees, moveMonth, overtimeHours, readAttendance, salaryTable, saveEmployee,
  saveMonth, saveSalaries, setEmployeeActive, weekday, type EmployeeInput,
} from '@/services/payroll';
import { payslipHtml } from '@/services/payslip';
import { defaultPermissions, type Actor } from '@/services/permissions';
import { loadSettings } from '@/services/settings';
import { setUpShop } from '@/services/users';
import { createTestDb } from './testDb';

const admin: Actor = { id: 1, username: 'owner', role: 'admin', permissions: defaultPermissions('admin') };
const manager: Actor = { id: 2, username: 'm', role: 'manager', permissions: defaultPermissions('manager') };
const MONTH = '2026-06'; // 30 days, starts on a Monday
let db: Database;
beforeEach(async () => {
  db = await createTestDb();
  await setUpShop(db, { shopName: 'Bakery & Co', restaurant: false, currencySymbol: 'Rs.', currencyCode: 'LKR', username: 'owner', password: 'secret1' });
});
const employee = (over: Partial<EmployeeInput> = {}) => saveEmployee(db, admin, {
  employee_code: 'E1', full_name: 'Saman', contact_number: '', department: '', designation: 'Baker', date_of_joining: '', basic_salary: 54000, allowances: 6000,
  bank_name: '', bank_account_number: '', bank_account_name: '', notes: '', ...over,
});
const day = (n: number) => `${MONTH}-${String(n).padStart(2, '0')}`;

test('months, weekdays and weekend overtime', () => {
  expect([moveMonth('2026-12', 1), moveMonth('2026-01', -1), weekday('2026-06-01'), weekday('2026-06-07')]).toEqual(['2027-01', '2025-12', 0, 6]);
  const hours = (date: string, time_in: string, time_out: string, ot_hours = 0) => overtimeHours({ attendance_date: date, time_in, time_out, ot_hours });
  expect(hours('2026-06-06', '09:00', '17:30')).toBe(4.5);
  expect(hours('2026-06-06', '14:00', '15:00')).toBe(1);
  expect(hours('2026-06-06', '08:00', '12:00')).toBe(0);
  expect(hours('2026-06-07', '10:00', '')).toBe(9);
  expect(hours('2026-06-05', '08:00', '22:00')).toBe(0);
  expect(hours('2026-06-05', '', '', 2)).toBe(2);
});

test('four days of leave are free, half days and later leave are deducted, overtime is paid', async () => {
  const id = await employee();
  await saveMonth(db, admin, id, MONTH, {
    ...Object.fromEntries([1, 2, 3, 4, 5, 8].map((n) => [day(n), { state: 'absent' as const }])), [day(9)]: { state: 'half_day' }, [day(10)]: { state: 'late' }, [day(11)]: { state: 'ot', hours: 3 },
  });
  // 54000 / 30 = 1800 a day and 200 an hour
  const [item] = (await getSalaries(db, MONTH)).items;
  expect(item).toMatchObject({ attendance_deduction: 2 * 1800 + 900, ot_pay: 900, net_pay: 56400 });
  expect(item.calculation_notes).toBe('6 leave (4 paid, 2 unpaid), 1 half-day, 1 late (not deducted), 30-day month, 3 OT hrs');
  await saveMonth(db, admin, id, MONTH, {});
  expect(await listAttendance(db, MONTH)).toEqual([]);
  expect((await calculateSalaries(db, MONTH))[0].net_pay).toBe(60000);
});

test('a draft keeps what was typed when it is calculated again, and a final month never changes', async () => {
  const id = await employee();
  await employee({ employee_code: 'E2', full_name: 'Amal', basic_salary: 30000, allowances: 0 });
  const { items } = await getSalaries(db, MONTH);
  expect(items.map((i) => i.full_name)).toEqual(['Amal', 'Saman']);
  const typed = items.map((i) => (i.employee_id === id ? { ...i, manual_deduction: 5000, deduction_notes: 'Advance' } : { ...i, manual_override_amount: 12345 }));
  await saveSalaries(db, admin, MONTH, typed);
  await saveMonth(db, admin, id, MONTH, Object.fromEntries([1, 2, 3, 4, 5].map((n) => [day(n), { state: 'absent' as const }])));
  const draft = await getSalaries(db, MONTH);
  expect(draft.run).toMatchObject({ status: 'draft', total_payout: 55000 + 12345 });
  await setEmployeeActive(db, admin, id, false);
  const again = await calculateSalaries(db, MONTH, draft.items);
  expect(again.map((i) => i.net_pay)).toEqual([12345, 53200]);
  await saveSalaries(db, admin, MONTH, again, true);
  const final = await getSalaries(db, MONTH);
  expect(final.run).toMatchObject({ status: 'finalized', total_payout: 65545 });
  await expect(saveSalaries(db, admin, MONTH, again)).rejects.toThrow('final');
  await employee({ employee_code: 'E3' });
  expect((await getSalaries(db, MONTH)).items).toEqual(final.items);
  expect((await calculateSalaries(db, moveMonth(MONTH, 1))).map((i) => i.employee_code).sort()).toEqual(['E2', 'E3']);
  const html = payslipHtml(final.items, MONTH, await loadSettings(db));
  expect(html).toContain('Bakery &#38; Co');
  expect(html).toContain('Other deduction (Advance)');
  expect(html.match(/<section>/g)).toHaveLength(2);
  expect(salaryTable(final.items)[0].total!.at(-1)).toBe(65545);
});

test('imports a sheet: dates, times, statuses and mistakes', async () => {
  const id = await employee({ employee_code: '1001' });
  const text = ['Employee Code,Date,Time In,Time Out', '1001.0,2026-06-02,09:00,18:00', '1001,03/06/2026,9:30 AM,6:00 PM', '1001,4-6-2026,09:00,12:00', '1001,06/25/2026,,',
    '1001,2026-06-07,09:00:00,17:00:00', '9,2026-06-01,09:00,', '1001,31/31/2026,09:00,', '1001,2026-06-08,nine,'].join('\r\n');
  const { rows, errors } = await readAttendance(db, text);
  expect(rows.map((r) => [r.attendance_date, r.time_in, r.time_out, r.status])).toEqual([
    [day(2), '09:00', '18:00', 'present'], [day(3), '09:30', '18:00', 'late'], [day(4), '09:00', '12:00', 'half_day'], [day(25), '', '', 'absent'], [day(7), '09:00', '17:00', 'present']]);
  expect(errors).toEqual(['Line 7: No active employee has the code "9".', 'Line 8: "31/31/2026" is not a date such as 2027-01-31.', 'Line 9: "nine" is not a time such as 09:05.']);
  await importAttendance(db, admin, rows);
  await importAttendance(db, admin, rows);
  const saved = await listAttendance(db, MONTH, id);
  expect(saved).toHaveLength(5);
  expect(countMonth(saved)).toEqual({ leave: 1, paidLeave: 1, unpaidLeave: 0, half: 1, late: 1, overtime: 9 });
  // Saving the calendar without the late day keeps the times of the others
  await saveMonth(db, admin, id, MONTH, { [day(4)]: { state: 'half_day' }, [day(25)]: { state: 'absent' }, [day(7)]: { state: 'ot', hours: 9 } });
  const after = await listAttendance(db, MONTH, id);
  expect(after.find((r) => r.attendance_date === day(7))).toMatchObject({ time_in: '09:00', ot_hours: 0 });
  expect(after.some((r) => r.attendance_date === day(3))).toBe(false);
  await expect(readAttendance(db, 'employee_code,date\n1001,2026-06-01')).rejects.toThrow('time_in');
});

test('imports an Excel file, with dates and times as Excel keeps them', async () => {
  const id = await employee({ employee_code: '1001' });
  const sheet = (rows: string) => `<?xml version="1.0"?><worksheet><sheetData>${rows}</sheetData></worksheet>`;
  const xlsx = (rows: string, more = '') => zipSync({
    'xl/workbook.xml': strToU8(`<workbook>${more}<bookViews><workbookView xWindow="0" activeTab="1"/></bookViews><sheets><sheet name="Notes" sheetId="1" r:id="rId1"/><sheet name="June &amp; July" sheetId="2" r:id="rId2"/></sheets></workbook>`),
    'xl/_rels/workbook.xml.rels': strToU8('<Relationships><Relationship Id="rId2" Type="x" Target="worksheets/sheet2.xml"/><Relationship Id="rId1" Type="x" Target="worksheets/sheet1.xml"/></Relationships>'),
    'xl/sharedStrings.xml': strToU8('<sst><si><t>Employee Code</t></si><si><t>Date</t></si><si><r><t>Time</t></r><r><t xml:space="preserve"> In</t></r></si><si><t>Time Out</t></si></sst>'),
    'xl/worksheets/sheet1.xml': strToU8(sheet('<row r="1"><c r="A1"><v>1</v></c></row>')), 'xl/worksheets/sheet2.xml': strToU8(sheet(rows)),
  });
  const head = '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c><c r="D1" t="s"><v>3</v></c></row>';
  const { rows, errors } = await readAttendance(db, xlsx(`${head}<row r="2"><c r="A2"><v>1001</v></c><c r="B2" s="1"><v>46175</v></c><c r="C2" s="2"><v>0.375</v></c><c r="D2"><v>0.75</v></c></row>
    <row r="3"/><row r="4"><c r="A4" t="inlineStr"><is><t>1001</t></is></c><c r="B4" t="str"><v>2026-06-03</v></c><c r="C4" s="2"/><c r="D4"/></row><row r="5"><c r="A5"><v>7</v></c><c r="B5"><v>46175</v></c></row>`));
  expect(rows).toEqual([
    { employee_id: id, attendance_date: day(2), time_in: '09:00', time_out: '18:00', status: 'present', ot_hours: 0 },
    { employee_id: id, attendance_date: day(3), time_in: '', time_out: '', status: 'absent', ot_hours: 0 }]);
  expect(errors).toEqual(['Line 5: No active employee has the code "7".']);
  const old = await readAttendance(db, xlsx(`${head}<row r="2"><c r="A2"><v>1001</v></c><c r="B2"><v>44713</v></c></row>`, '<workbookPr date1904="1"/>'));
  expect(old.rows[0].attendance_date).toBe(day(2));
  await expect(readAttendance(db, Uint8Array.from([0x50, 0x4b, 3, 4, 9]))).rejects.toThrow('cannot be read');
  await expect(readAttendance(db, Uint8Array.from([0xd0, 0xcf, 0x11, 0xe0]))).rejects.toThrow('old Excel file');
});

test('checks codes and permission', async () => {
  await employee();
  await expect(employee({ employee_code: 'e1' })).rejects.toThrow('already used');
  await expect(employee({ employee_code: ' ' })).rejects.toThrow('employee code');
  await expect(saveEmployee(db, manager, (await listEmployees(db))[0], 1)).rejects.toThrow('not allowed');
  await expect(saveSalaries(db, manager, MONTH, [])).rejects.toThrow('not allowed');
});
