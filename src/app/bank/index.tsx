import { router } from 'expo-router';
import { useCallback } from 'react';
import { listAccounts } from '@/services/bank';
import { getChequeTotals, refreshCheques } from '@/services/cheques';
import { formatMoney } from '@/services/money';
import { toMoney } from '@/services/settlement';
import { useReady, useUser } from '@/stores/app';
import { AmountRow } from '@/ui/AmountRow';
import { Button, Card, Message, Row, Screen } from '@/ui/components';
import { LimitNotice } from '@/ui/LimitNotice';
import { useLoad } from '@/ui/useLoad';

export default function BankScreen() {
  const { db, settings } = useReady();
  const { salesLimit } = useUser();
  const { data, error } = useLoad(useCallback(async () => {
    await refreshCheques(db);
    const [accounts, cheques] = await Promise.all([listAccounts(db, false, salesLimit), getChequeTotals(db, salesLimit)]);
    return { accounts, cheques };
  }, [db, salesLimit]), { live: true });
  const due = data?.cheques.reduce((sum, c) => sum + c.due, 0) ?? 0;
  const waiting = data?.cheques.reduce((sum, c) => sum + c.count, 0) ?? 0;
  return (
    <Screen>
      <Message text={error} />
      <LimitNotice />
      {data ? <Card><AmountRow label="In all accounts" amount={toMoney(data.accounts.reduce((sum, a) => sum + a.balance, 0))} strong /></Card> : null}
      <Row icon="swap-horizontal-outline" title="Move money" subtitle="Between accounts, or from and to the till" onPress={() => router.push('/bank/move')} />
      <Row
        icon="document-text-outline" title="Cheques" onPress={() => router.push('/bank/cheques')}
        subtitle={waiting ? `${waiting} waiting${due ? `, ${due} due by today` : ''}` : 'None waiting'}
      />
      {data?.accounts.map((a) => (
        <Row
          key={a.id} icon={a.account_type === 'cash' ? 'cash-outline' : 'library-outline'} title={`${a.name}  •  ${formatMoney(a.balance, settings)}`}
          subtitle={[a.bank_name, a.account_number, !a.is_active && 'Turned off'].filter(Boolean).join('  •  ')} onPress={() => router.push(`/bank/${a.id}`)}
        />
      ))}
      <Button title="Add account" variant="secondary" onPress={() => router.push('/bank/account/new')} />
    </Screen>
  );
}
