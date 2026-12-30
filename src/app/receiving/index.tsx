import { router } from 'expo-router';
import { useCallback, useState } from 'react';
import { formatMoney } from '@/services/money';
import { listDeliveries } from '@/services/suppliers';
import { useReady } from '@/stores/app';
import { useDelivery } from '@/stores/delivery';
import { Button, Field, Row } from '@/ui/components';
import { ListPage } from '@/ui/ListPage';
import { useLoad } from '@/ui/useLoad';

const PAGE = 50;

export default function DeliveriesScreen() {
  const { db, settings } = useReady();
  const draft = useDelivery((s) => s.lines.length);
  const [search, setSearch] = useState('');
  const [limit, setLimit] = useState(PAGE);
  const { data, error } = useLoad(useCallback(() => listDeliveries(db, search, limit), [db, search, limit]), { live: true });
  return (
    <ListPage
      data={data} error={error} limit={limit} onMore={() => setLimit(limit + PAGE)} keyOf={(d) => d.batch_id}
      empty={search ? 'Nothing found.' : 'No deliveries yet.'}
      header={(
        <>
          <Button title={draft ? `Continue delivery (${draft} item(s))` : 'Receive stock'} onPress={() => router.push('/receiving/new')} />
          <Field label="Search supplier, GRN or supplier bill" value={search} onChangeText={(text) => { setSearch(text); setLimit(PAGE); }} autoCorrect={false} />
        </>
      )}
      render={(d) => (
        <Row
          icon="cube-outline" title={`${d.supplier}  •  ${formatMoney(d.total, settings)}`} onPress={() => router.push(`/receiving/${d.batch_id}`)}
          subtitle={[d.received_at.slice(0, 10), d.grn_number, d.reference_number, `${d.items} item(s)`, d.owed > 0 && `Owed ${formatMoney(d.owed, settings)}`].filter(Boolean).join('  •  ')}
        />
      )}
    />
  );
}
