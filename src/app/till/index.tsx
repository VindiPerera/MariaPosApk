import { useCallback, useState } from 'react';
import { logAction } from '@/services/audit';
import { formatMoney } from '@/services/money';
import { parseNumber } from '@/services/numbers';
import { addTillEntry, getShiftSummary, listTillEntries, requireShift, type CashDirection } from '@/services/shifts';
import { useReady, useUser } from '@/stores/app';
import { AmountRow } from '@/ui/AmountRow';
import { Body, Button, Card, Choice, Field, Message, Screen, useAction } from '@/ui/components';
import { confirm } from '@/ui/confirm';
import { openDrawer } from '@/ui/print';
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
  const drawer = useAction();
  const open = () => confirm('Open the cash drawer?', 'This is written in the audit log.', 'Open', () => void drawer.run(async () => {
    // Written first, so a try counts even when the printer does not answer
    await logAction(db, user, 'no_sale_drawer_open', { type: 'till', details: 'Cash drawer opened without a sale' });
    await openDrawer(settings);
  }));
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
        <Field label="Amount" required value={amount} onChangeText={setAmount} keyboardType="decimal-pad" />
        <Field label="What is it for?" required value={note} onChangeText={setNote} />
        <Message text={error} />
        <Button title="Save" onPress={save} busy={busy} />
      </Card>
      {settings.printer_address ? (
        <Card title="Cash drawer">
          <Message text={drawer.error} />
          <Button title="Open the drawer" variant="secondary" onPress={open} busy={drawer.busy} />
        </Card>
      ) : null}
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
