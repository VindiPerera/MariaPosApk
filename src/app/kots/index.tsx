import { useCallback } from 'react';
import { formatOrderNumber, listKots } from '@/services/kot';
import { formatQuantity } from '@/services/numbers';
import { kotHtml } from '@/services/receipt';
import { useReady, useUser } from '@/stores/app';
import { Body, Button, Card, Message, Screen, useAction } from '@/ui/components';
import { printReceipt } from '@/ui/print';
import { useLoad } from '@/ui/useLoad';

export default function KotsScreen() {
  const { db, settings } = useReady();
  const user = useUser();
  // Cashiers see only their own tickets, like on the desktop
  const userId = user.role === 'cashier' ? user.id : undefined;
  const load = useCallback(() => listKots(db, { userId }), [db, userId]);
  const { data, error: loadError } = useLoad(load);
  const { busy, error, run } = useAction();
  return (
    <Screen>
      <Message text={error || loadError} />
      {data?.map((t) => (
        <Card key={t.id} title={`Order #${formatOrderNumber(t.order_number)}${t.table_number ? `  •  Table ${t.table_number}` : ''}`}>
          <Body>{t.time}  •  {t.cashier}</Body>
          {t.items.map((i, n) => (
            <Body key={n}>{formatQuantity(i.quantity)}{i.unit_label ? ` ${i.unit_label}` : ''} x {i.product_name}{i.is_parcel ? ' (pack)' : ''}</Body>
          ))}
          <Button title="Print again" variant="secondary" disabled={busy} onPress={() => run(async () => { await printReceipt(kotHtml(t, settings, { copy: true }), settings, { kitchen: true }); })} />
        </Card>
      ))}
      {data && !data.length ? <Message kind="info" text="No kitchen tickets yet." /> : null}
    </Screen>
  );
}
