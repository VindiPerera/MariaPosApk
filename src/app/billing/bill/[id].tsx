import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { EXTRA_LABELS } from '@/services/cart';
import { formatOrderNumber } from '@/services/kot';
import { formatMoney } from '@/services/money';
import { formatQuantity } from '@/services/numbers';
import { can } from '@/services/permissions';
import { billHtml, returnHtml } from '@/services/receipt';
import { listReturnsOfSale, REFUND_METHODS, revertBill, type RefundMethod } from '@/services/returns';
import { getBill, getOpenBill, PAYMENT_LABELS } from '@/services/sales';
import { useReady, useUser } from '@/stores/app';
import { useCart } from '@/stores/cart';
import { Body, Button, Card, Choice, Field, Message, Screen, useAction } from '@/ui/components';
import { printReceipt, shareHtml } from '@/ui/print';
import { Sheet } from '@/ui/Sheet';
import { useLoad } from '@/ui/useLoad';

export default function BillScreen() {
  // `copy` is set when an old bill is opened from the sales history
  const params = useLocalSearchParams<{ id: string; copy?: string }>();
  const id = Number(params.id);
  const copy = params.copy === '1';
  const { db, settings } = useReady();
  const user = useUser();
  const [reverting, setReverting] = useState(false);
  const load = useCallback(async () => {
    const [bill, returns] = await Promise.all([getBill(db, id), listReturnsOfSale(db, id)]);
    return { bill, returns };
  }, [db, id]);
  const { data, error: loadError, reload } = useLoad(load);
  const { busy, error, run } = useAction();
  const bill = data?.bill;
  if (!bill) return <Screen><Message text={data ? 'This bill does not exist.' : loadError} /></Screen>;

  const { returns } = data;
  const money = (value: number) => formatMoney(value, settings);
  const isCredit = bill.payment_method === 'credit';
  const refunded = returns.reduce((sum, r) => sum + r.total, 0);
  const html = () => billHtml(bill, settings, { copy });
  return (
    <Screen>
      <Stack.Screen options={{ title: copy ? 'Bill' : 'Sale finished' }} />
      <Card title={money(bill.total)}>
        <Body>{bill.invoice_number}  •  {bill.date}</Body>
        <Body>{[bill.payment_method && PAYMENT_LABELS[bill.payment_method], bill.customer_name, bill.cashier].filter(Boolean).join('  •  ')}</Body>
        {bill.order_number ? <Body>Order #{formatOrderNumber(bill.order_number)}</Body> : null}
        {bill.table_number ? <Body>Table {bill.table_number}</Body> : null}
        {isCredit ? <Body>Sold on credit: {money(Math.abs(bill.balance))}</Body>
          : bill.balance ? <Body>{copy ? 'Change given' : 'Change to give'}: {money(Math.abs(bill.balance))}</Body> : null}
      </Card>
      <Card title="Items">
        {bill.items.map((i, n) => (
          <Body key={n}>{formatQuantity(i.quantity)}{i.unit ? ` ${i.unit}` : ''} x {i.product_name}  •  {money(i.quantity * i.unit_price)}</Body>
        ))}
        {bill.extras.map((x) => <Body key={x.label}>{EXTRA_LABELS[x.label]}  •  {money(x.amount)}</Body>)}
      </Card>
      {returns.map((r) => (
        <Card key={r.id} title={`${r.notes.startsWith('FULL BILL REVERT') ? 'Reverted' : 'Returned'}: ${money(r.total)}`}>
          <Body>{r.return_number}  •  {r.date}  •  {r.cashier}</Body>
          {r.items.map((i, n) => <Body key={n}>{formatQuantity(i.quantity)}{i.unit ? ` ${i.unit}` : ''} x {i.product_name}</Body>)}
          <Body>{r.notes}</Body>
          <Button title="Print return" variant="secondary" disabled={busy} onPress={() => run(async () => { await printReceipt(returnHtml(r, settings), settings); })} />
        </Card>
      ))}
      <Message text={error} />
      <Button title={copy ? 'Print a copy' : 'Print'} onPress={() => run(async () => { await printReceipt(html(), settings); })} busy={busy} />
      <Button title="Share as PDF" variant="secondary" onPress={() => run(() => shareHtml(html(), settings, bill.items.length))} disabled={busy} />
      {copy ? null : <Button title="New bill" variant="secondary" onPress={() => router.back()} disabled={busy} />}
      {isCredit || returns.length ? null : (
        <Button
          title="Add items to this bill" variant="secondary" disabled={busy}
          onPress={() => run(async () => { await useCart.getState().openBill(await getOpenBill(db, user, id)); router.dismissTo('/billing'); })}
        />
      )}
      {copy && can(user, 'can_process_returns') && refunded < bill.total ? (
        <Button title="Return items" variant="secondary" onPress={() => router.push(`/sales/return/${id}`)} disabled={busy} />
      ) : null}
      {copy && can(user, 'can_manage_users') && !returns.length ? (
        <Button title="Revert whole bill" variant="danger" onPress={() => setReverting(true)} disabled={busy} />
      ) : null}
      {reverting ? (
        <RevertSheet
          onClose={() => setReverting(false)}
          onRevert={async (method, reason) => { await revertBill(db, user, id, method, reason); reload(); }}
        />
      ) : null}
    </Screen>
  );
}

function RevertSheet({ onRevert, onClose }: { onRevert: (method: RefundMethod, reason: string) => Promise<void>; onClose: () => void }) {
  const [method, setMethod] = useState<RefundMethod>('cash');
  const [reason, setReason] = useState('');
  const { busy, error, run } = useAction();
  return (
    <Sheet title="Revert the whole bill?" onClose={onClose}>
      <Body>Everything goes back into stock and the customer gets the full amount back. This cannot be undone.</Body>
      <Choice label="Pay back by" value={method} options={REFUND_METHODS} onChange={setMethod} />
      <Field label="Reason" required value={reason} onChangeText={setReason} />
      <Message text={error} />
      <Button title="Revert bill" variant="danger" busy={busy} onPress={() => run(async () => { await onRevert(method, reason); onClose(); })} />
    </Sheet>
  );
}
