import { router } from 'expo-router';
import { useCallback, useState } from 'react';
import { formatMoney } from '@/services/money';
import { parseNumber } from '@/services/numbers';
import { closeShift, getOpenShift, getShiftSummary, listShifts } from '@/services/shifts';
import { useReady, useUser } from '@/stores/app';
import { Button, Card, Field, Message, Row, Screen, useAction } from '@/ui/components';
import { confirm } from '@/ui/confirm';
import { ShiftReport } from '@/ui/ShiftReport';
import { useLoad } from '@/ui/useLoad';

export default function ShiftsScreen() {
  const { db, settings } = useReady();
  const user = useUser();
  const [counted, setCounted] = useState('');
  const [notes, setNotes] = useState('');
  const load = useCallback(async () => {
    const open = await getOpenShift(db, user.id);
    return { current: open && (await getShiftSummary(db, open.id)), shifts: await listShifts(db, user) };
  }, [db, user]);
  const { data, error: loadError, reload } = useLoad(load);
  const { busy, error, run } = useAction();

  const close = () => run(async () => {
    // An empty box must not be saved as an empty drawer
    if (!counted.trim()) throw new Error('Count the cash and enter the amount.');
    const cash = parseNumber(counted, 'Cash', 99_999_999);
    confirm('End this shift?', `Cash counted: ${formatMoney(cash, settings)}`, 'End shift', () => void run(async () => {
      const id = await closeShift(db, user, cash, notes);
      setCounted('');
      setNotes('');
      reload();
      router.push(`/shifts/${id}`);
    }));
  });

  return (
    <Screen>
      <Message text={loadError} />
      {data?.current ? (
        <>
          <ShiftReport shift={data.current} />
          <Card title="End shift">
            <Field label="Cash counted in the drawer" required value={counted} onChangeText={setCounted} keyboardType="decimal-pad" />
            <Field label="Notes (optional)" value={notes} onChangeText={setNotes} />
            <Message text={error} />
            <Button title="End shift" onPress={close} busy={busy} />
          </Card>
        </>
      ) : data ? <Message kind="info" text="You have no open shift. It starts when you open Billing or Till." /> : null}
      {data?.shifts.filter((s) => s.id !== data.current?.id).map((s) => (
        <Row
          key={s.id} icon="swap-horizontal-outline" title={`${s.cashier}  •  ${s.end_time ? formatMoney(s.total_sales, settings) : 'Open'}`}
          subtitle={`${s.start_time}${s.end_time ? ` to ${s.end_time}` : ''}`} onPress={() => router.push(`/shifts/${s.id}`)}
        />
      ))}
    </Screen>
  );
}
