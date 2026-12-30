import { router } from 'expo-router';
import { useCallback, useState } from 'react';
import { listExpenses } from '@/services/expenses';
import { formatMoney } from '@/services/money';
import { useReady } from '@/stores/app';
import { AmountRow } from '@/ui/AmountRow';
import { Button, Card, Field, Row } from '@/ui/components';
import { ListPage } from '@/ui/ListPage';
import { useLoad } from '@/ui/useLoad';
import { usePeriod } from '@/ui/usePeriod';

const PAGE = 50;

export default function ExpensesScreen() {
  const { db, settings } = useReady();
  const [search, setSearch] = useState('');
  const [limit, setLimit] = useState(PAGE);
  const { from, to, valid, picker } = usePeriod('month', () => setLimit(PAGE));
  const { data, error } = useLoad(useCallback(
    async () => (valid ? listExpenses(db, { from, to, search }, limit) : null), [db, from, to, search, limit, valid]), { live: true });
  return (
    <ListPage
      data={data?.rows ?? null} error={error} limit={limit} onMore={() => setLimit(limit + PAGE)} keyOf={(e) => e.id} empty="No expenses found."
      header={(
        <>
          <Button title="Add expense" onPress={() => router.push('/expenses/new')} />
          <Row icon="repeat-outline" title="Repeating expenses" subtitle="Rent, salaries, loans" onPress={() => router.push('/expenses/plans')} />
          <Row icon="pricetags-outline" title="Categories" onPress={() => router.push('/expenses/categories')} />
          <Field label="Search" value={search} onChangeText={setSearch} autoCorrect={false} />
          {picker}
          {data ? <Card><AmountRow label={`${data.count} expense(s)`} amount={data.total} strong /></Card> : null}
        </>
      )}
      render={(e) => (
        <Row
          icon={e.repeats ? 'repeat-outline' : 'wallet-outline'} title={`${e.description}  •  ${formatMoney(e.amount, settings)}`}
          subtitle={[e.expense_date, e.category, e.user, e.notes].filter(Boolean).join('  •  ')} onPress={() => router.push(`/expenses/${e.id}`)}
        />
      )}
    />
  );
}
