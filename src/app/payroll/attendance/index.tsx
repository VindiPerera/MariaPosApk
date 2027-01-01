import { File } from 'expo-file-system';
import { router } from 'expo-router';
import { useCallback, useState } from 'react';
import { formatQuantity } from '@/services/numbers';
import { ATTENDANCE_COLUMNS, countMonth, importAttendance, listAttendance, listEmployees, readAttendance, thisMonth, type Attendance } from '@/services/payroll';
import { useReady, useUser } from '@/stores/app';
import { Body, Button, Card, Message, Row, Screen, useAction } from '@/ui/components';
import { dayFromToday } from '@/ui/dates';
import { MonthPicker } from '@/ui/MonthPicker';
import { shareCsv } from '@/ui/print';
import { useLoad } from '@/ui/useLoad';
import { isOldExcel, isXlsx } from '@/services/xlsx';

const MAX_SHOWN = 20;

export default function AttendanceScreen() {
  const { db } = useReady();
  const actor = useUser();
  const [month, setMonth] = useState(thisMonth(dayFromToday()));
  const [file, setFile] = useState<{ rows: Attendance[]; errors: string[] } | null>(null);
  const [done, setDone] = useState('');
  const { busy, error, run } = useAction();
  const { data, error: loadError, reload } = useLoad(useCallback(
    async () => ({ employees: await listEmployees(db, true), records: await listAttendance(db, month) }), [db, month]));
  const choose = () => run(async () => {
    const picked = await File.pickFileAsync({ mimeTypes: '*/*' });
    if (picked.canceled) return;
    setDone('');
    setFile(null);
    const bytes = await picked.result.bytes();
    setFile(await readAttendance(db, isXlsx(bytes) || isOldExcel(bytes) ? bytes : await picked.result.text()));
  });
  const save = () => run(async () => {
    if (!file) return;
    await importAttendance(db, actor, file.rows);
    setDone(`Imported ${file.rows.length} row(s).`);
    setFile(null);
    reload();
  });
  return (
    <Screen>
      <MonthPicker month={month} onChange={setMonth} />
      <Message text={loadError} />
      {data?.employees.map((e) => {
        const c = countMonth(data.records.filter((r) => r.employee_id === e.id));
        return (
          <Row
            key={e.id} icon="calendar-outline" title={e.full_name} onPress={() => router.push(`/payroll/attendance/${e.id}?month=${month}`)}
            subtitle={[c.leave && `${c.leave} leave${c.unpaidLeave ? ` (${c.unpaidLeave} unpaid)` : ''}`, c.half && `${c.half} half day`, c.late && `${c.late} late`,
              c.overtime && `${formatQuantity(c.overtime)} h overtime`].filter(Boolean).join('  •  ') || 'Worked every day'}
          />
        );
      })}
      {data && !data.employees.length ? <Message kind="info" text="Add employees first." /> : null}
      <Card title="Import an Excel or CSV file">
        <Body>Columns: {ATTENDANCE_COLUMNS.join(', ')}. A row without a time in counts as leave.</Body>
        <Button title="Share an empty sheet" variant="secondary" disabled={busy} onPress={() => run(() => shareCsv('attendance', `${ATTENDANCE_COLUMNS.join(',')}\r\nEMP001,${dayFromToday()},09:00,18:00\r\n`))} />
        <Button title="Choose file" variant="secondary" disabled={busy} onPress={choose} />
        {file ? <Button title={`Import ${file.rows.length} row(s)`} onPress={save} busy={busy} disabled={!file.rows.length} /> : null}
        <Message text={error} />
        <Message kind="info" text={done} />
        {file?.errors.slice(0, MAX_SHOWN).map((e) => <Body key={e}>{e}</Body>)}
        {file && file.errors.length > MAX_SHOWN ? <Body>and {file.errors.length - MAX_SHOWN} more</Body> : null}
      </Card>
    </Screen>
  );
}
