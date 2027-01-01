import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { formatMoney } from '@/services/money';
import { formatQuantity, parseNumber } from '@/services/numbers';
import {
  countMonth, daysIn, FREE_LEAVE_DAYS, getEmployee, isMonth, listAttendance, markOf, salaryEffect, saveMonth, thisMonth, weekday, type DayMark,
} from '@/services/payroll';
import { useReady, useUser } from '@/stores/app';
import { Body, Button, Card, Choice, Field, Message, Screen, useAction } from '@/ui/components';
import { dayFromToday } from '@/ui/dates';
import { Text } from '@/ui/Text';
import { colors, tint } from '@/ui/theme';
import { useLoad } from '@/ui/useLoad';

const STATES = [{ value: 'absent', label: 'Leave' }, { value: 'half_day', label: 'Half day' }, { value: 'late', label: 'Late' }, { value: 'ot', label: 'Overtime' }] as const;
const SHORT = { absent: 'Leave', half_day: 'Half', late: 'Late', ot: 'OT' };
const COLOR = { absent: '#b3261e', half_day: '#8a5a00', late: '#1f62b0', ot: '#12724f' };
const WEEK = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export default function LeaveScreen() {
  const params = useLocalSearchParams<{ id: string; month?: string }>();
  const id = Number(params.id);
  const month = params.month && isMonth(params.month) ? params.month : thisMonth(dayFromToday());
  const { db, settings } = useReady();
  const actor = useUser();
  const [brush, setBrush] = useState<DayMark['state']>('absent');
  const [hours, setHours] = useState('1');
  const [changed, setChanged] = useState<Record<string, DayMark> | null>(null);
  const { busy, error, run } = useAction();
  const { data, error: loadError } = useLoad(useCallback(async () => {
    const employee = await getEmployee(db, id);
    if (!employee) throw new Error('This employee no longer exists.');
    const records = await listAttendance(db, month, id);
    return { employee, records: new Map(records.map((r) => [r.attendance_date, r])), marks: Object.fromEntries(records.flatMap((r) => { const mark = markOf(r); return mark ? [[r.attendance_date, mark]] : []; })) as Record<string, DayMark> };
  }, [db, id, month]));
  if (!data) return <Screen><Message text={loadError} /></Screen>;

  const marks = changed ?? data.marks;
  const days = Array.from({ length: daysIn(month) }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`);
  const tap = (day: string) => run(async () => {
    const mark: DayMark = brush === 'ot' ? { state: 'ot', hours: parseNumber(hours, 'Hours', 24) } : { state: brush };
    if (mark.state === 'ot' && !mark.hours) throw new Error('Enter the hours of overtime.');
    const old = marks[day];
    const next = { ...marks };
    // The same mark again takes it away
    if (old?.state === mark.state && (old.state !== 'ot' || mark.state !== 'ot' || old.hours === mark.hours)) delete next[day];
    else next[day] = mark;
    setChanged(next);
  });
  const save = () => run(async () => { await saveMonth(db, actor, id, month, marks); router.back(); });
  // An imported day that was not changed still has its times
  const counts = countMonth(Object.entries(marks).map(([attendance_date, m]) => (m === data.marks[attendance_date] ? data.records.get(attendance_date)! :
    { attendance_date, time_in: '', time_out: '', status: m.state === 'ot' ? 'present' as const : m.state, ot_hours: m.state === 'ot' ? m.hours : 0 })));
  const effect = salaryEffect(data.employee.basic_salary, month, counts);
  const cells: (string | null)[] = [...Array<null>(weekday(days[0])).fill(null), ...days];
  while (cells.length % 7) cells.push(null);
  return (
    <Screen>
      <Stack.Screen options={{ title: `${data.employee.full_name}, ${month}` }} />
      <Card>
        <Choice label="Choose, then tap the days" value={brush} options={STATES} onChange={setBrush} />
        {brush === 'ot' ? <Field label="Hours of overtime" value={hours} onChangeText={setHours} keyboardType="decimal-pad" /> : null}
        <View>
          <View style={styles.week}>{WEEK.map((d) => <Text key={d} style={styles.head}>{d}</Text>)}</View>
          {Array.from({ length: cells.length / 7 }, (_, w) => (
            <View key={w} style={styles.week}>
              {cells.slice(w * 7, w * 7 + 7).map((day, i) => {
                if (!day) return <View key={i} style={styles.cell} />;
                const mark = marks[day];
                const label = mark ? (mark.state === 'ot' ? `OT ${formatQuantity(mark.hours)}h` : SHORT[mark.state]) : '';
                return (
                  <Pressable
                    key={i} onPress={() => void tap(day)} accessibilityRole="button" accessibilityLabel={`${day}${label ? `, ${label}` : ''}`}
                    style={[styles.cell, styles.day, mark && { borderColor: COLOR[mark.state], backgroundColor: tint(COLOR[mark.state]) }]}
                  >
                    <Text style={[styles.number, mark && { color: COLOR[mark.state] }]}>{Number(day.slice(8))}</Text>
                    {label ? <Text style={[styles.mark, { color: COLOR[mark.state] }]} numberOfLines={1}>{label}</Text> : null}
                  </Pressable>
                );
              })}
            </View>
          ))}
        </View>
        <Body>Days without a mark are normal paid days. Tap a marked day again to clear it.</Body>
      </Card>
      <Card title="This month">
        <Body>Leave: {counts.leave} ({counts.paidLeave} paid, {counts.unpaidLeave} unpaid)  •  Half days: {counts.half}  •  Late: {counts.late}  •  Overtime: {formatQuantity(counts.overtime)} h</Body>
        <Body>Deduction: {formatMoney(effect.deduction, settings)}  •  Overtime pay: {formatMoney(effect.overtimePay, settings)}</Body>
        <Body>The first {FREE_LEAVE_DAYS} days of leave in a month are paid. Late days are not deducted.</Body>
      </Card>
      <Message text={error} />
      <Button title="Save" onPress={save} busy={busy} />
      <Button title="Clear the month" variant="secondary" onPress={() => setChanged({})} disabled={busy} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  week: { flexDirection: 'row', gap: 4, marginBottom: 4 },
  head: { flex: 1, textAlign: 'center', fontSize: 12, fontWeight: '600', color: colors.textSecondary },
  cell: { flex: 1, minHeight: 50 },
  day: { borderWidth: 1, borderColor: colors.inputBorder, borderRadius: 8, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surface },
  number: { fontSize: 15, fontWeight: '600', color: colors.text },
  mark: { fontSize: 11, fontWeight: '600' },
});
