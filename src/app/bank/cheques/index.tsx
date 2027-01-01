import { router } from 'expo-router';
import { useCallback, useState } from 'react';
import { CHEQUE_STATUS, getChequeTotals, listCheques, refreshCheques, type ChequeDirection } from '@/services/cheques';
import { formatMoney } from '@/services/money';
import { useReady, useUser } from '@/stores/app';
import { AmountRow } from '@/ui/AmountRow';
import { Button, Card, Choice, Field, Row } from '@/ui/components';
import { dayFromToday } from '@/ui/dates';
import { ListPage } from '@/ui/ListPage';
import { LimitNotice } from '@/ui/LimitNotice';
import { useLoad } from '@/ui/useLoad';

const PAGE = 50;
const DIRECTIONS = [{ value: 'received', label: 'Received' }, { value: 'issued', label: 'Issued' }] as const;
const STATUSES = [{ value: 'pending', label: 'Waiting' }, { value: 'done', label: 'Finished' }] as const;

export default function ChequesScreen() {
  const { db, settings } = useReady();
  const { salesLimit } = useUser();
  const [direction, setDirection] = useState<ChequeDirection>('received');
  const [status, setStatus] = useState<'pending' | 'done'>('pending');
  const [search, setSearch] = useState('');
  const [limit, setLimit] = useState(PAGE);
  const { data, error } = useLoad(useCallback(async () => {
    await refreshCheques(db);
    const [cheques, totals] = await Promise.all([listCheques(db, { direction, status, search }, limit, salesLimit), getChequeTotals(db, salesLimit)]);
    return { cheques, totals: totals.find((t) => t.direction === direction) };
  }, [db, direction, status, search, limit, salesLimit]), { live: true });
  const today = dayFromToday();
  return (
    <ListPage
      data={data?.cheques ?? null} error={error} limit={limit} onMore={() => setLimit(limit + PAGE)} keyOf={(c) => c.id} empty="No cheques found."
      header={(
        <>
          <Choice label="Cheques" value={direction} options={DIRECTIONS} onChange={(value) => { setDirection(value); setLimit(PAGE); }} />
          <Choice label="Show" value={status} options={STATUSES} onChange={(value) => { setStatus(value); setLimit(PAGE); }} />
          <Field label="Search name, number or bank" value={search} onChangeText={setSearch} autoCorrect={false} />
          <LimitNotice />
          {data?.totals ? <Card><AmountRow label={`${data.totals.count} waiting, ${data.totals.due} due by today`} amount={data.totals.total} strong /></Card> : null}
          <Button title="Add a cheque" variant="secondary" onPress={() => router.push(`/bank/cheques/edit?direction=${direction}`)} />
        </>
      )}
      render={(c) => (
        <Row
          icon="document-text-outline" title={`${c.party || 'Cheque'}  •  ${formatMoney(c.amount, settings)}`} onPress={() => router.push(`/bank/cheques/${c.id}`)}
          subtitle={[c.cheque_date, c.cheque_no && `No ${c.cheque_no}`, c.bank_name,
            c.status !== 'pending' ? CHEQUE_STATUS[c.status] : c.cheque_date <= today ? 'Due' : ''].filter(Boolean).join('  •  ')}
        />
      )}
    />
  );
}
