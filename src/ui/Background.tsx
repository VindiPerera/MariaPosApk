import { useEffect } from 'react';
import { sendWaitingSms } from '@/services/sms';
import { AppState } from 'react-native';
import { formatOrderNumber, KOT_SECTIONS } from '@/services/kot';
import { formatQuantity } from '@/services/numbers';
import { kotHtml } from '@/services/receipt';
import { useApp, useReady } from '@/stores/app';
import { runScale } from '@/stores/scale';
import { autoSync, useSync } from '@/stores/sync';
import { runWaiterServer, useWaiterOrders } from '@/stores/waiterOrders';
import { Body, Button, Message, useAction } from './components';
import { printReceipt } from './print';
import { Sheet } from './Sheet';

/** As often as the desktop. */
const SYNC_EVERY = 60_000;

/** Work that goes on whatever screen is open: cloud sync, orders from waiters' phones, and the scale. */
export function Background() {
  const { db, settings, license } = useReady();
  const user = useApp((s) => s.user);
  const signedIn = !!user;
  useEffect(() => { void useSync.getState().loadStatus().catch(() => undefined); }, [db]);
  useEffect(() => {
    if (!signedIn) return;
    autoSync();
    const timer = setInterval(autoSync, SYNC_EVERY);
    const listener = AppState.addEventListener('change', (state) => { if (state === 'active') autoSync(); });
    return () => { clearInterval(timer); listener.remove(); };
  }, [signedIn]);

  useEffect(() => {
    if (!signedIn) return;
    const send = () => void sendWaitingSms(db).catch(() => undefined);
    send();
    const timer = setInterval(send, SYNC_EVERY);
    return () => clearInterval(timer);
  }, [db, signedIn]);

  const serving = license.valid && settings.restaurant_mode === '1' && settings.table_management_enabled === '1' && settings.waiter_api_enabled === '1';
  useEffect(() => (serving ? runWaiterServer(db) : undefined), [db, serving]);
  const weighing = license.valid && settings.scale_enabled === '1';
  useEffect(() => (weighing ? runScale(Number(settings.scale_port), settings.scale_unit) : undefined), [weighing, settings.scale_port, settings.scale_unit]);
  return <NewTicket />;
}

/** One ticket at a time, so none is missed. */
function NewTicket() {
  const { settings } = useReady();
  const ticket = useWaiterOrders((s) => s.tickets[0]);
  const waiting = useWaiterOrders((s) => s.tickets.length);
  const done = useWaiterOrders((s) => s.done);
  const { busy, error, run } = useAction();
  const section = KOT_SECTIONS.find((s) => s.value === ticket?.section)?.label;
  if (!ticket) return null;
  return (
    <Sheet title={`Waiter order: table ${ticket.table_number}  •  #${formatOrderNumber(ticket.order_number)}${section ? `  •  ${section}` : ''}`} closeTitle="Close" onClose={() => done(ticket.id)}>
      {ticket.items.map((i, n) => (
        <Body key={n}>{formatQuantity(i.quantity)}{i.unit_label ? ` ${i.unit_label}` : ''} x {i.product_name}</Body>
      ))}
      {waiting > 1 ? <Message kind="info" text={`${waiting - 1} more waiting.`} /> : null}
      <Message text={error} />
      <Button title="Print for the kitchen" busy={busy} onPress={() => run(async () => { await printReceipt(kotHtml(ticket, settings), settings, { kitchen: ticket.section || true }); done(ticket.id); })} />
    </Sheet>
  );
}
