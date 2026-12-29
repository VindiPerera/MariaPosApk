import { router } from 'expo-router';
import { useCallback } from 'react';
import { formatMoney } from '@/services/money';
import { formatQuantity } from '@/services/numbers';
import { listWastage } from '@/services/wastage';
import { useReady } from '@/stores/app';
import { Button, Message, Row, Screen } from '@/ui/components';
import { useLoad } from '@/ui/useLoad';

export default function WastageScreen() {
  const { db, settings } = useReady();
  const load = useCallback(() => listWastage(db), [db]);
  const { data, error } = useLoad(load);
  return (
    <Screen>
      <Button title="Record wastage" onPress={() => router.push('/wastage/new')} />
      <Message text={error} />
      {data?.map((w) => (
        <Row
          key={w.id} icon="trash-outline" title={`${formatQuantity(w.quantity)} × ${w.product_name}`}
          subtitle={[w.reason, formatMoney(w.cost, settings), w.created_at, w.username].filter(Boolean).join('  •  ')}
          onPress={() => router.push(`/wastage/${w.id}`)}
        />
      ))}
      {data && !data.length ? <Message kind="info" text="No wastage recorded." /> : null}
    </Screen>
  );
}
