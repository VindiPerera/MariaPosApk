import { router } from 'expo-router';
import { useCallback, useState } from 'react';
import { listHeld, takeHeld, type HeldOrder } from '@/services/heldOrders';
import { formatMoney } from '@/services/money';
import { formatQuantity } from '@/services/numbers';
import { useReady } from '@/stores/app';
import { useCart } from '@/stores/cart';
import { Body, Button, Message, Row, useAction } from '@/ui/components';
import { confirm } from '@/ui/confirm';
import { ListPage } from '@/ui/ListPage';
import { ORDER_TYPES } from '@/ui/orderTypes';
import { Sheet } from '@/ui/Sheet';
import { useLoad } from '@/ui/useLoad';

/** Bills that were put aside, newest first. */
export default function HeldScreen() {
  const { db, settings } = useReady();
  const { data, error, reload } = useLoad(useCallback(() => listHeld(db), [db]));
  const [open, setOpen] = useState<HeldOrder | null>(null);
  const { busy, error: openError, run } = useAction();
  const typeOf = (h: HeldOrder) => (settings.restaurant_mode === '1' ? ORDER_TYPES.find((t) => t.value === h.cart.orderType)?.label : '');
  const resume = (h: HeldOrder) => run(async () => {
    await useCart.getState().resume(h.id);
    setOpen(null);
    router.dismissTo('/billing');
    router.push('/billing/cart');
  });
  const remove = (h: HeldOrder) => confirm('Delete this held bill?', 'All its items will be removed.', 'Delete', () => void run(async () => { await takeHeld(db, h.id); setOpen(null); reload(); }));
  return (
    <>
      <ListPage
        data={data} error={error} keyOf={(h) => h.id} empty="No bills are on hold." header={<Message text={open ? '' : openError} />}
        render={(h) => (
          <Row
            icon="pause-circle-outline" title={`${h.cart.customer.name || `Bill ${h.id}`}  •  ${formatMoney(h.total, settings)}`}
            subtitle={[typeOf(h), `${h.items} item(s)`, h.created_at.slice(0, 16), h.by].filter(Boolean).join('  •  ')} onPress={() => setOpen(h)}
          />
        )}
      />
      {open ? (
        <Sheet title={open.cart.customer.name || `Bill ${open.id}`} closeTitle="Close" onClose={() => setOpen(null)}>
          {open.cart.lines.map((l) => <Body key={l.key}>{formatQuantity(l.quantity)}{l.unit ? ` ${l.unit}` : ''} x {l.product_name}</Body>)}
          <Message text={openError} />
          <Button title="Go on with this bill" busy={busy} onPress={() => void resume(open)} />
          <Button title="Delete" variant="danger" disabled={busy} onPress={() => remove(open)} />
        </Sheet>
      ) : null}
    </>
  );
}
