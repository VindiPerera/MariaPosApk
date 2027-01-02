import { useCallback, useState } from 'react';
import { formatOrderNumber, KOT_SECTIONS, listKots, type KotTicket } from '@/services/kot';
import { formatQuantity } from '@/services/numbers';
import { kotHtml } from '@/services/receipt';
import { useReady, useUser } from '@/stores/app';
import { Body, Button, Card, Field, Message, useAction } from '@/ui/components';
import { ListPage } from '@/ui/ListPage';
import { printReceipt } from '@/ui/print';
import { useLoad } from '@/ui/useLoad';
import { usePeriod } from '@/ui/usePeriod';

const PAGE = 100;

export default function KotsScreen() {
  const { db, settings } = useReady();
  const user = useUser();
  const [search, setSearch] = useState('');
  const [limit, setLimit] = useState(PAGE);
  const { from, to, valid, picker } = usePeriod('week', () => setLimit(PAGE));
  // Cashiers see only their own tickets, like on the desktop
  const userId = user.role === 'cashier' ? user.id : undefined;
  const load = useCallback(async (): Promise<KotTicket[]> => (valid ? listKots(db, { userId, search, from, to, limit }) : []), [db, userId, search, from, to, valid, limit]);
  const { data, error: loadError } = useLoad(load);
  const { busy, error, run } = useAction();
  return (
    <ListPage
      data={data} error={loadError} keyOf={(t) => t.id} empty="No kitchen tickets found." limit={limit} onMore={() => setLimit(limit + PAGE)}
      header={(
        <>
          <Field label="Search order number, table or cashier" value={search} onChangeText={setSearch} autoCorrect={false} />
          {picker}
          <Message text={error} />
        </>
      )}
      render={(t) => (
        <Card title={[`Order #${formatOrderNumber(t.order_number)}`, t.table_number && `Table ${t.table_number}`, KOT_SECTIONS.find((s) => s.value === t.section)?.label].filter(Boolean).join('  •  ')}>
          <Body>{t.time}  •  {t.cashier}</Body>
          {t.items.map((i, n) => (
            <Body key={n}>{formatQuantity(i.quantity)}{i.unit_label ? ` ${i.unit_label}` : ''} x {i.product_name}{i.is_parcel ? ' (pack)' : ''}</Body>
          ))}
          <Button
            title="Print again" variant="secondary" disabled={busy}
            onPress={() => run(async () => { await printReceipt(kotHtml(t, settings, { copy: true }), settings, { kitchen: t.section || true }); })}
          />
        </Card>
      )}
    />
  );
}
