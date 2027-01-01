import { router } from 'expo-router';
import { useCallback, useState } from 'react';
import { listCustomers } from '@/services/customers';
import { formatMoney } from '@/services/money';
import { useReady, useUser } from '@/stores/app';
import { Button, Field, Row } from '@/ui/components';
import { ListPage } from '@/ui/ListPage';
import { LimitNotice } from '@/ui/LimitNotice';
import { useLoad } from '@/ui/useLoad';

const PAGE = 50;

export default function CustomersScreen() {
  const { db, settings } = useReady();
  const { salesLimit } = useUser();
  const [search, setSearch] = useState('');
  const [limit, setLimit] = useState(PAGE);
  const { data, error } = useLoad(useCallback(() => listCustomers(db, search, limit, salesLimit), [db, search, limit, salesLimit]), { live: true });
  return (
    <ListPage
      data={data} error={error} limit={limit} onMore={() => setLimit(limit + PAGE)} keyOf={(c) => c.id}
      empty={search ? 'Nothing found.' : 'No customers yet. They are also added when you type a name on a bill.'}
      header={(
        <>
          <LimitNotice />
          <Button title="Add customer" onPress={() => router.push('/customers/new')} />
          <Field label="Search name, phone or email" value={search} onChangeText={(text) => { setSearch(text); setLimit(PAGE); }} autoCorrect={false} autoCapitalize="none" />
        </>
      )}
      render={(c) => (
        <Row
          icon="person-outline" title={c.name} onPress={() => router.push(`/customers/${c.id}`)}
          subtitle={[c.phone, `${c.bills} bill(s)`, formatMoney(c.spent, settings), c.owed > 0 && `Owes ${formatMoney(c.owed, settings)}`].filter(Boolean).join('  •  ')}
        />
      )}
    />
  );
}
