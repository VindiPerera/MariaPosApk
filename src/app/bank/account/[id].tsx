import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { deleteAccount, getAccount, saveAccount } from '@/services/bank';
import { parseNumber } from '@/services/numbers';
import { useReady, useUser } from '@/stores/app';
import { Button, Card, Choice, Field, Message, Screen, Toggle, useAction } from '@/ui/components';
import { confirm } from '@/ui/confirm';
import { useLoad } from '@/ui/useLoad';

const TYPES = [{ value: 'bank', label: 'Bank account' }, { value: 'cash', label: 'Cash' }] as const;
const EMPTY = { account_type: 'bank' as 'bank' | 'cash', name: '', bank_name: '', branch: '', account_number: '', holder_name: '', notes: '', opening: '', overdrawn: false, active: true };

export default function AccountFormScreen() {
  const { id: param } = useLocalSearchParams<{ id: string }>();
  const id = param === 'new' ? undefined : Number(param);
  const { db } = useReady();
  const user = useUser();
  const [typed, setTyped] = useState<Partial<typeof EMPTY>>({});
  const { data: account, error: loadError } = useLoad(useCallback(async () => (id ? getAccount(db, id) : null), [db, id]));
  const { busy, error, run } = useAction();
  if (id && !account) return <Screen><Message text={loadError} /></Screen>;

  const form = {
    ...EMPTY, ...(account ? { ...account, opening: String(Math.abs(account.opening_balance)), overdrawn: account.opening_balance < 0, active: !!account.is_active } : {}), ...typed,
  };
  const bind = (key: 'name' | 'bank_name' | 'branch' | 'account_number' | 'holder_name' | 'notes' | 'opening') =>
    ({ value: form[key], onChangeText: (value: string) => setTyped({ ...typed, [key]: value }) });
  const save = () => run(async () => {
    const opening = parseNumber(form.opening, 'Opening balance', 9_999_999_999);
    await saveAccount(db, user, { ...form, opening_balance: form.overdrawn ? -opening : opening, is_active: form.active }, id);
    router.back();
  });
  const remove = () => confirm('Delete this account?', form.name, 'Delete', () => void run(async () => {
    if (id) await deleteAccount(db, user, id);
    router.dismissTo('/bank');
  }));
  return (
    <Screen>
      <Stack.Screen options={{ title: id ? 'Account details' : 'Add account' }} />
      <Card>
        <Choice label="Kind" value={form.account_type} options={TYPES} onChange={(account_type) => setTyped({ ...typed, account_type })} />
        <Field label="Account name" required {...bind('name')} />
        <Field label="Opening balance" hint="The money in it before the first entry here" keyboardType="decimal-pad" {...bind('opening')} />
        <Toggle label="The opening balance is below zero (overdraft)" value={form.overdrawn} onChange={(overdrawn) => setTyped({ ...typed, overdrawn })} />
        {form.account_type === 'bank' ? (
          <>
            <Field label="Bank (optional)" {...bind('bank_name')} />
            <Field label="Branch (optional)" {...bind('branch')} />
            <Field label="Account number (optional)" keyboardType="number-pad" {...bind('account_number')} />
            <Field label="Account holder (optional)" {...bind('holder_name')} />
          </>
        ) : null}
        <Field label="Notes (optional)" {...bind('notes')} />
        {account && !account.is_system ? <Toggle label="In use" value={form.active} onChange={(active) => setTyped({ ...typed, active })} /> : null}
      </Card>
      <Message text={error} />
      <Button title="Save" onPress={save} busy={busy} />
      {account && !account.is_system ? <Button title="Delete account" variant="danger" onPress={remove} disabled={busy} /> : null}
    </Screen>
  );
}
