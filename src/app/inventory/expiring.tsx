import { router } from 'expo-router';
import { useCallback } from 'react';
import { formatQuantity } from '@/services/numbers';
import { listExpiring } from '@/services/products';
import { useReady } from '@/stores/app';
import { Message, Row, Screen } from '@/ui/components';
import { useLoad } from '@/ui/useLoad';

export default function ExpiringScreen() {
  const { db } = useReady();
  const load = useCallback(() => listExpiring(db), [db]);
  const { data, error } = useLoad(load);
  return (
    <Screen>
      <Message kind="info" text="Stock that has expired or expires within 30 days." />
      <Message text={error} />
      {data?.map((b) => (
        <Row
          key={b.batch_id} icon="calendar-outline" title={b.name}
          subtitle={[`Expires ${b.expire_date}`, `${formatQuantity(b.quantity)} left`, b.lot_number && `Lot ${b.lot_number}`].filter(Boolean).join('  •  ')}
          onPress={() => router.push(`/inventory/stock/${b.product_id}`)}
        />
      ))}
      {data && !data.length ? <Message kind="info" text="Nothing expires soon." /> : null}
    </Screen>
  );
}
