import { useCallback, useState } from 'react';
import { formatMoney } from '@/services/money';
import { parseNumber } from '@/services/numbers';
import { addTillEntry, getShiftSummary, listTillEntries, requireShift, type CashDirection } from '@/services/shifts';
import { useReady, useUser } from '@/stores/app';
import { AmountRow } from '@/ui/AmountRow';
import { Body, Button, Card, Choice, Field, Message, Screen, useAction } from '@/ui/components';
import { ShiftGate } from '@/ui/ShiftGate';
import { useLoad } from '@/ui/useLoad';

const DIRECTIONS: { value: CashDirection; label: string }[] = [{ value: 'Cash In', label: 'Cash in' }, { value: 'Cash Out', label: 'Cash out' }];

export default function TillScreen() {
  return <ShiftGate><Till /></ShiftGate>;
}

function Till() {
  const { db, settings } = useReady();
  const user = useUser();
  const [type, setType] = useState<CashDirection>('Cash In');
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const load = useCallback(async () => {
    const { id } = await requireShift(db, user.id);
    const [summary, entries] = await Promise.all([getShiftSummary(db, id), listTillEntries(db, id)]);
    return { summary, entries };
  }, [db, user.id]);
  const { data, error: loadError, reload } = useLoad(load);
  const { busy, error, run } = useAction();
  const save = () => run(async () => {
    await addTillEntry(db, user, type, parseNumber(amount, 'Amount', 99_999_999), note);
    setAmount('');
    setNote('');
    reload();
  });

  return (
    <Screen>
      <Message text={loadError} />
      {data ? <Card title="This shift"><AmountRow label="Cash that should be in the drawer" amount={data.summary.expected_cash} strong /></Card> : null}
      <Card title="Add or take cash">
        <Choice label="Type" value={type} options={DIRECTIONS} onChange={setType} />
        <Field label="Amount" value={amount} onChangeText={setAmount} keyboardType="decimal-pad" />
        <Field label="What is it for?" value={note} onChangeText={setNote} />
        <Message text={error} />
        <Button title="Save" onPress={save} busy={busy} />
      </Card>
      {data?.entries.length ? (
        <Card title="Entries in this shift">
          {data.entries.map((e) => (
            <Body key={e.id}>{e.transaction_type === 'Cash In' ? '+' : '−'} {formatMoney(e.amount, settings)}  •  {e.note}{'\n'}{e.created_at}</Body>
          ))}
        </Card>
      ) : null}
    </Screen>
  );
}
