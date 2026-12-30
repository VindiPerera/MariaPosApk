import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { getCheque, saveCheque, type ChequeDirection } from '@/services/cheques';
import { parseNumber } from '@/services/numbers';
import { useReady, useUser } from '@/stores/app';
import { Button, Card, Choice, Field, Message, Screen, useAction } from '@/ui/components';
import { dayFromToday } from '@/ui/dates';
import { useLoad } from '@/ui/useLoad';

const DIRECTIONS = [{ value: 'received', label: 'Received' }, { value: 'issued', label: 'Issued' }] as const;
interface Form { direction: ChequeDirection; party: string; cheque_no: string; bank_name: string; cheque_date: string; amount: string; notes: string }

export default function ChequeFormScreen() {
  const params = useLocalSearchParams<{ id?: string; direction?: string }>();
  const id = params.id ? Number(params.id) : undefined;
  const { db } = useReady();
  const user = useUser();
  const [typed, setTyped] = useState<Partial<Form>>({});
  const { data: cheque, error: loadError } = useLoad(useCallback(async () => (id ? getCheque(db, id) : null), [db, id]));
  const { busy, error, run } = useAction();
  if (id && !cheque) return <Screen><Message text={loadError} /></Screen>;

  const form: Form = {
    direction: cheque?.direction ?? (params.direction === 'issued' ? 'issued' : 'received'), party: cheque?.party ?? '', cheque_no: cheque?.cheque_no ?? '',
    bank_name: cheque?.bank_name ?? '', cheque_date: cheque?.cheque_date ?? dayFromToday(), amount: cheque ? String(cheque.amount) : '', notes: cheque?.notes ?? '', ...typed,
  };
  const bind = (key: Exclude<keyof Form, 'direction'>) => ({ value: form[key], onChangeText: (value: string) => setTyped({ ...typed, [key]: value }) });
  const save = () => run(async () => {
    await saveCheque(db, user, { ...form, cheque_date: form.cheque_date.trim(), amount: parseNumber(form.amount, 'Amount', 9_999_999_999) }, id);
    router.back();
  });
  return (
    <Screen>
      <Stack.Screen options={{ title: id ? 'Edit cheque' : 'Add a cheque' }} />
      <Card>
        {id ? null : <Choice label="Kind" value={form.direction} options={DIRECTIONS} onChange={(direction) => setTyped({ ...typed, direction })} />}
        <Field label={form.direction === 'received' ? 'From' : 'To'} {...bind('party')} />
        <Field label="Cheque number" required={!id} {...bind('cheque_no')} />
        <Field label="Bank (optional)" {...bind('bank_name')} />
        <Field label="Cheque date" required placeholder="YYYY-MM-DD" {...bind('cheque_date')} />
        {cheque && cheque.source_type !== 'manual' ? null : <Field label="Amount" required keyboardType="decimal-pad" {...bind('amount')} />}
        <Field label="Notes (optional)" {...bind('notes')} />
      </Card>
      {id ? null : <Message kind="info" text="Cheques from bills, credit payments and suppliers are added by themselves." />}
      <Message text={error} />
      <Button title="Save" onPress={save} busy={busy} />
    </Screen>
  );
}
