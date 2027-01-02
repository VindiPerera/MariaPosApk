import { Stack, useLocalSearchParams } from 'expo-router';
import { useCallback } from 'react';
import { formatMoney } from '@/services/money';
import { formatQuantity } from '@/services/numbers';
import { deliveryHtml } from '@/services/receipt';
import { getDelivery } from '@/services/suppliers';
import { useReady } from '@/stores/app';
import { AmountRow } from '@/ui/AmountRow';
import { Body, Button, Card, Message, Screen, useAction } from '@/ui/components';
import { printReceipt, shareHtml } from '@/ui/print';
import { useLoad } from '@/ui/useLoad';

export default function DeliveryScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { db, settings } = useReady();
  const { data, error: loadError } = useLoad(useCallback(() => getDelivery(db, id), [db, id]));
  const { busy, error, run } = useAction();
  if (!data) return <Screen><Message text={loadError} /></Screen>;
  const { delivery, lines } = data;
  const money = (value: number) => formatMoney(value, settings);
  return (
    <Screen>
      <Stack.Screen options={{ title: delivery.grn_number }} />
      <Card title={delivery.supplier}>
        <Body>{[delivery.received_at.slice(0, 10), delivery.reference_number, delivery.location === 'warehouse' ? 'Into the Store' : ''].filter(Boolean).join('  •  ')}</Body>
        <AmountRow label="Total" amount={delivery.total} strong />
        <AmountRow label="Paid" amount={delivery.paid} />
        <AmountRow label="Still to pay" amount={delivery.owed} />
        {delivery.notes ? <Body>{delivery.notes}</Body> : null}
      </Card>
      <Card title="Items">
        {lines.map((l, i) => (
          <Body key={i}>
            {l.product_name}{'\n'}{formatQuantity(l.quantity)} {l.unit} x {money(l.unit_cost)} = {money(l.total_cost)}{'\n'}
            {[`Sells at ${money(l.unit_price)}`, l.lot && `Lot ${l.lot}`, l.expiry && `Expires ${l.expiry}`].filter(Boolean).join('  •  ')}
          </Body>
        ))}
      </Card>
      <Message text={error} />
      <Button title="Print" busy={busy} onPress={() => run(async () => { await printReceipt(deliveryHtml(delivery, lines, settings), settings); })} />
      <Button title="Share as PDF" variant="secondary" disabled={busy} onPress={() => run(() => shareHtml(deliveryHtml(delivery, lines, settings), settings, lines.length))} />
    </Screen>
  );
}
