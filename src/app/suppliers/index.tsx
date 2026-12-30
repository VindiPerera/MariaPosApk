import { router } from 'expo-router';
import { useCallback, useState } from 'react';
import { formatMoney } from '@/services/money';
import { listSuppliers } from '@/services/suppliers';
import { useReady } from '@/stores/app';
import { AmountRow } from '@/ui/AmountRow';
import { Button, Card, Field, Row } from '@/ui/components';
import { ListPage } from '@/ui/ListPage';
import { useLoad } from '@/ui/useLoad';

export default function SuppliersScreen() {
  const { db, settings } = useReady();
  const [search, setSearch] = useState('');
  const { data, error } = useLoad(useCallback(() => listSuppliers(db, search), [db, search]), { live: true });
  const owed = data?.reduce((sum, s) => sum + s.owed, 0) ?? 0;
  return (
    <ListPage
      data={data} error={error} keyOf={(s) => s.id} empty={search ? 'Nothing found.' : 'No suppliers yet.'}
      header={(
        <>
          <Button title="Add supplier" onPress={() => router.push('/suppliers/edit/new')} />
          <Field label="Search name, contact or phone" value={search} onChangeText={setSearch} autoCorrect={false} />
          {owed > 0 ? <Card><AmountRow label="You owe" amount={owed} strong /></Card> : null}
        </>
      )}
      render={(s) => (
        <Row
          icon="business-outline" title={s.name} onPress={() => router.push(`/suppliers/${s.id}`)}
          subtitle={[s.contact_person, s.phone, s.owed > 0 && `You owe ${formatMoney(s.owed, settings)}`].filter(Boolean).join('  •  ')}
        />
      )}
    />
  );
}
