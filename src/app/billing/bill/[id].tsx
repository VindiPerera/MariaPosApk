import { router, useLocalSearchParams } from 'expo-router';
import { useCallback } from 'react';
import { formatOrderNumber } from '@/services/kot';
import { formatMoney } from '@/services/money';
import { formatQuantity } from '@/services/numbers';
import { billHtml } from '@/services/receipt';
import { getBill, PAYMENT_LABELS } from '@/services/sales';
import { useReady } from '@/stores/app';
import { Body, Button, Card, Message, Screen, useAction } from '@/ui/components';
import { printHtml, shareHtml } from '@/ui/print';
import { useLoad } from '@/ui/useLoad';

export default function BillScreen() {
  const id = Number(useLocalSearchParams<{ id: string }>().id);
  const { db, settings } = useReady();
  const load = useCallback(async () => ({ bill: await getBill(db, id) }), [db, id]);
  const { data, error: loadError } = useLoad(load);
  const { busy, error, run } = useAction();
  const bill = data?.bill;
  if (!bill) return <Screen><Message text={data ? 'This bill does not exist.' : loadError} /></Screen>;

  const money = (value: number) => formatMoney(value, settings);
  const isCredit = bill.payment_method === 'credit';
  return (
    <Screen>
      <Card title={money(bill.total)}>
        <Body>{bill.invoice_number}  •  {bill.date}</Body>
        <Body>{bill.payment_method ? PAYMENT_LABELS[bill.payment_method] : ''}  •  {bill.customer_name}</Body>
        {bill.order_number ? <Body>Order #{formatOrderNumber(bill.order_number)}</Body> : null}
        {bill.table_number ? <Body>Table {bill.table_number}</Body> : null}
        {isCredit ? <Body>Amount due: {money(Math.abs(bill.balance))}</Body>
          : bill.balance ? <Body>Change to give: {money(Math.abs(bill.balance))}</Body> : null}
      </Card>
      <Card title="Items">
        {bill.items.map((i, n) => (
          <Body key={n}>{formatQuantity(i.quantity)}{i.unit ? ` ${i.unit}` : ''} x {i.product_name}  •  {money(i.quantity * i.unit_price)}</Body>
        ))}
      </Card>
      <Message text={error} />
      <Button title="Print" onPress={() => run(async () => { await printHtml(billHtml(bill, settings)); })} busy={busy} />
      <Button title="Share as PDF" variant="secondary" onPress={() => run(() => shareHtml(billHtml(bill, settings), settings, bill.items.length))} disabled={busy} />
      <Button title="New bill" variant="secondary" onPress={() => router.back()} disabled={busy} />
    </Screen>
  );
}
