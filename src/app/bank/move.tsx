import { router } from 'expo-router';
import { useCallback, useState } from 'react';
import { listAccounts, moveMoney, type Place } from '@/services/bank';
import { formatMoney } from '@/services/money';
import { parseNumber } from '@/services/numbers';
import { useReady, useUser } from '@/stores/app';
import { Button, Card, Choice, Field, Message, Screen, useAction } from '@/ui/components';
import { confirm } from '@/ui/confirm';
import { dayFromToday } from '@/ui/dates';
import { useLoad } from '@/ui/useLoad';

const toPlace = (value: string): Place => (value === 'till' ? 'till' : Number(value));

export default function MoveMoneyScreen() {
  const { db, settings } = useReady();
  const user = useUser();
  const [from, setFrom] = useState('till');
  const [to, setTo] = useState('');
  const [amount, setAmount] = useState('');
  const [day, setDay] = useState(dayFromToday());
  const [reference, setReference] = useState('');
  const [description, setDescription] = useState('');
  const { data, error: loadError } = useLoad(useCallback(() => listAccounts(db, true, user.salesLimit), [db, user.salesLimit]));
  const { busy, error, run } = useAction();
  const options = [{ value: 'till', label: 'Till (my drawer)' }, ...(data ?? []).map((a) => ({ value: String(a.id), label: `${a.name} (${formatMoney(a.balance, settings)})` }))];
  const usesTill = from === 'till' || to === 'till';

  const save = () => run(async () => {
    if (!to) throw new Error('Choose where the money goes.');
    const value = parseNumber(amount, 'Amount', 9_999_999_999);
    const move = async () => {
      await moveMoney(db, user, { from: toPlace(from), to: toPlace(to), amount: value, day: day.trim(), reference, description });
      router.back();
    };
    const source = data?.find((a) => String(a.id) === from);
    if (source && value > source.balance) {
      confirm('More than the balance', `${source.name} will go below zero.`, 'Move anyway', () => void run(move));
    } else await move();
  });
  return (
    <Screen>
      <Message text={loadError} />
      <Card>
        <Choice label="From" value={from} options={options} onChange={setFrom} />
        <Choice label="To" value={to} options={options} onChange={setTo} />
        <Field label="Amount" required value={amount} onChangeText={setAmount} keyboardType="decimal-pad" />
        {usesTill ? null : <Field label="Date" required placeholder="YYYY-MM-DD" value={day} onChangeText={setDay} />}
        <Field label="Slip or reference number (optional)" value={reference} onChangeText={setReference} />
        <Field label="Note (optional)" value={description} onChangeText={setDescription} />
      </Card>
      {usesTill ? <Message kind="info" text="Your shift must be open. The till shows this as cash in or cash out." /> : null}
      <Message text={error} />
      <Button title="Move money" onPress={save} busy={busy} />
    </Screen>
  );
}
