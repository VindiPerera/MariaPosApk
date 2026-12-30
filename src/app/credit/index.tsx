import { router } from 'expo-router';
import { useCallback, useState } from 'react';
import { listDebtors } from '@/services/customers';
import { formatMoney } from '@/services/money';
import { useReady } from '@/stores/app';
import { AmountRow } from '@/ui/AmountRow';
import { Card, Field, Row } from '@/ui/components';
import { dayFromToday } from '@/ui/dates';
import { ListPage } from '@/ui/ListPage';
import { ShareTables } from '@/ui/ShareTables';
import { useLoad } from '@/ui/useLoad';

export default function CreditScreen() {
  const { db, settings } = useReady();
  const [search, setSearch] = useState('');
  const { data, error } = useLoad(useCallback(() => listDebtors(db, search), [db, search]), { live: true });
  return (
    <ListPage
      data={data} error={error} keyOf={(d) => d.id} empty={search ? 'Nothing found.' : 'Nobody owes you money.'}
      header={(
        <>
          <Field label="Search name or phone" value={search} onChangeText={setSearch} autoCorrect={false} />
          {data?.length ? <Card title={`${data.length} customer(s)`}><AmountRow label="Owed to you" amount={data.reduce((sum, d) => sum + d.owed, 0)} strong /></Card> : null}
          {data?.length ? (
            <ShareTables
              title="Credit" period={dayFromToday()} load={async () => [{
                title: 'Customers who owe', columns: [{ label: 'Customer', kind: 'text' as const }, { label: 'Phone', kind: 'text' as const }, { label: 'Bills', kind: 'number' as const }, { label: 'Since', kind: 'text' as const }, { label: 'Owes', kind: 'money' as const }],
                rows: data.map((d) => [d.name, d.phone ?? '', d.bills, d.since.slice(0, 10), d.owed]), total: ['Total', '', null, '', data.reduce((sum, d) => sum + d.owed, 0)],
              }]}
            />
          ) : null}
        </>
      )}
      render={(d) => (
        <Row
          icon="person-outline" title={`${d.name}  •  ${formatMoney(d.owed, settings)}`} onPress={() => router.push(`/credit/${d.id}`)}
          subtitle={[d.phone, `${d.bills} bill(s)`, `since ${d.since.slice(0, 10)}`].filter(Boolean).join('  •  ')}
        />
      )}
    />
  );
}
