import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { deleteEntry, ENTRY_TYPES, getEntry, MANUAL_TYPES, saveEntry, type ManualType } from '@/services/bank';
import { parseNumber } from '@/services/numbers';
import { useReady, useUser } from '@/stores/app';
import { Button, Card, Choice, Field, Message, Screen, useAction } from '@/ui/components';
import { confirm } from '@/ui/confirm';
import { dayFromToday } from '@/ui/dates';
import { useLoad } from '@/ui/useLoad';

const TYPES = MANUAL_TYPES.map((value) => ({ value, label: ENTRY_TYPES[value].label }));

export default function EntryScreen() {
  const params = useLocalSearchParams<{ id: string; account: string }>();
  const id = params.id === 'new' ? undefined : Number(params.id);
  const { db } = useReady();
  const user = useUser();
  const [typed, setTyped] = useState<Partial<{ type: ManualType; amount: string; day: string; reference: string; description: string }>>({});
  const { data: entry, error: loadError } = useLoad(useCallback(async () => (id ? getEntry(db, id) : null), [db, id]));
  const { busy, error, run } = useAction();
  if (id && !entry) return <Screen><Message text={loadError} /></Screen>;

  const form = {
    type: entry?.entry_type ?? 'deposit' as ManualType, amount: entry ? String(entry.amount) : '', day: entry?.day ?? dayFromToday(),
    reference: entry?.reference ?? '', description: entry?.description ?? '', ...typed,
  };
  const save = () => run(async () => {
    await saveEntry(db, user, Number(params.account), { ...form, amount: parseNumber(form.amount, 'Amount', 9_999_999_999), day: form.day.trim() }, id);
    router.back();
  });
  const remove = () => confirm('Delete this entry?', 'The balance changes back.', 'Delete', () => void run(async () => {
    if (id) await deleteEntry(db, user, id);
    router.back();
  }));
  return (
    <Screen>
      <Stack.Screen options={{ title: id ? 'Edit entry' : 'Add entry' }} />
      <Card>
        <Choice label="Kind" value={form.type} options={TYPES} onChange={(type) => setTyped({ ...typed, type })} />
        <Field label="Amount" required value={form.amount} onChangeText={(amount) => setTyped({ ...typed, amount })} keyboardType="decimal-pad" />
        <Field label="Date" required placeholder="YYYY-MM-DD" value={form.day} onChangeText={(day) => setTyped({ ...typed, day })} />
        <Field label="Slip or reference number (optional)" value={form.reference} onChangeText={(reference) => setTyped({ ...typed, reference })} />
        <Field label="Note (optional)" value={form.description} onChangeText={(description) => setTyped({ ...typed, description })} />
      </Card>
      <Message text={error} />
      <Button title="Save" onPress={save} busy={busy} />
      {id ? <Button title="Delete entry" variant="danger" onPress={remove} disabled={busy} /> : null}
    </Screen>
  );
}
