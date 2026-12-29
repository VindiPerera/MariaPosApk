import { useCallback } from 'react';
import { listAccounts } from '@/services/bank';
import { useReady } from '@/stores/app';
import { Body, Button, Card, Choice, Message, Screen } from '@/ui/components';
import { useLoad } from '@/ui/useLoad';
import { useSettingsForm } from '@/ui/useSettingsForm';

const KEYS = ['bank_card_sales_account', 'bank_transfer_sales_account'] as const;

export default function BankSettings() {
  const { db } = useReady();
  const { values, set, save, busy, error } = useSettingsForm(KEYS);
  const { data, error: loadError } = useLoad(useCallback(() => listAccounts(db, true), [db]));
  const options = [{ value: '', label: 'Do not add' }, ...(data ?? []).map((a) => ({ value: a.uuid, label: a.name }))];
  return (
    <Screen>
      <Card>
        <Body>Card and bank transfer payments can be added to an account by themselves. This starts with the next sale. Older sales are not added.</Body>
        <Choice label="Card sales go into" value={values.bank_card_sales_account} options={options} onChange={(value) => set('bank_card_sales_account', value)} />
        <Choice label="Bank transfer sales go into" value={values.bank_transfer_sales_account} options={options} onChange={(value) => set('bank_transfer_sales_account', value)} />
        {data && data.length < 2 ? <Message kind="info" text="Add your bank account under Bank & cash first." /> : null}
      </Card>
      <Message text={error || loadError} />
      <Button title="Save" onPress={save} busy={busy} />
    </Screen>
  );
}
