import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { exchangeItems } from '@/services/exchange';
import { addToCart, getPriceTiers, getTotals, type CartLine, type Sellable } from '@/services/cart';
import { getBill } from '@/services/sales';
import { formatQuantity, parseNumber, round6 } from '@/services/numbers';
import { getRefund, getReturnable, REFUND_METHODS, returnItems, type RefundMethod } from '@/services/returns';
import { sendWaitingSms } from '@/services/sms';
import { useReady, useUser } from '@/stores/app';
import { AmountRow } from '@/ui/AmountRow';
import { Body, Button, Card, Choice, Field, Message, Row, Screen, Toggle, useAction } from '@/ui/components';
import { finishSale } from '@/ui/print';
import { ProductPicker } from '@/ui/ProductPicker';
import { QuantitySheet } from '@/ui/QuantitySheet';
import { ShiftGate } from '@/ui/ShiftGate';
import { useLoad } from '@/ui/useLoad';

/** While someone is still typing, a half-written number counts as 0. */
const soFar = (text: string) => { try { return parseNumber(text, ''); } catch { return 0; } };

export default function ReturnScreen() {
  return <ShiftGate><ReturnItems /></ShiftGate>;
}

function ReturnItems() {
  const id = Number(useLocalSearchParams<{ id: string }>().id);
  const { db, settings } = useReady();
  const user = useUser();
  const [typed, setTyped] = useState<Record<number, string>>({});
  const [method, setMethod] = useState<RefundMethod>('cash');
  const [reason, setReason] = useState('');
  const load = useCallback(() => getReturnable(db, id), [db, id]);
  const { data: bill, error: loadError } = useLoad(load);
  const { busy, error, run } = useAction();
  const [exchange, setExchange] = useState(false);
  const [wholesale, setWholesale] = useState(false);
  const [taken, setTaken] = useState<CartLine[]>([]);
  const [picking, setPicking] = useState(false);
  const [picked, setPicked] = useState<Sellable | null>(null);
  const [reference, setReference] = useState('');
  if (!bill) return <Screen><Message text={loadError} /></Screen>;

  const lines = bill.lines.map((line) => {
    const left = round6(line.sold - line.returned);
    return { ...line, left, quantity: Math.min(soFar(typed[line.sale_item_id] ?? ''), left) };
  });
  const refund = getRefund(bill, Object.fromEntries(lines.map((l) => [l.sale_item_id, l.quantity])));
  const save = () => run(async () => {
    const quantities = Object.fromEntries(lines.map((l) => [l.sale_item_id, parseNumber(typed[l.sale_item_id] ?? '', l.product_name)]));
    if (!exchange) {
      await returnItems(db, user, id, { quantities, method, reason });
      router.back();
      return;
    }
    const done = await exchangeItems(db, user, settings, id, { quantities, reason, lines: taken, method, reference });
    router.replace(`/billing/bill/${done.saleId}`);
    void sendWaitingSms(db).catch(() => undefined);
    const newBill = await getBill(db, done.saleId);
    if (newBill) void finishSale(newBill, settings);
  });
  const total = getTotals(taken, settings).total;
  const toPay = total - refund.payOut;
  const take = async (product: Sellable, quantity: number) => {
    // What comes back now can be given out again
    const back = lines.filter((l) => l.product_id === product.id).reduce((sum, l) => sum + l.quantity, 0);
    setTaken(addToCart(taken, { ...product, stock: product.stock + back }, quantity, await getPriceTiers(db, product.id), { wholesale }));
  };

  return (
    <Screen>
      <Message kind="info" text={`Bill ${bill.invoice_number}`} />
      {lines.map((line) => (
        <Card key={line.sale_item_id} title={line.product_name}>
          {line.left > 0 ? (
            <Field
              label={`Quantity to return (up to ${formatQuantity(line.left)}${line.unit ? ` ${line.unit}` : ''})`} placeholder="0"
              value={typed[line.sale_item_id] ?? ''} onChangeText={(text) => setTyped({ ...typed, [line.sale_item_id]: text })}
              keyboardType={line.unit === null ? 'number-pad' : 'decimal-pad'}
            />
          ) : <Body>Already returned</Body>}
        </Card>
      ))}
      <Card title="Refund">
        <AmountRow label="Total" amount={refund.total} strong />
        {refund.offCredit > 0 ? <AmountRow label="Taken off what the customer owes" amount={refund.offCredit} /> : null}
        {refund.offCredit > 0 ? <AmountRow label="To pay back" amount={refund.payOut} /> : null}
        {bill.charges > 0 ? <Body>Service, delivery and takeaway charges are not paid back.</Body> : null}
        {exchange ? null : <Choice label="Pay back by" value={method} options={REFUND_METHODS} onChange={setMethod} />}
        <Field label="Reason" required value={reason} onChangeText={setReason} />
        <Body>The items go back into stock. If they are damaged, remove them afterwards in Inventory, Adjust stock.</Body>
      </Card>
      <Card title="Exchange">
        <Toggle label="The customer takes other items instead" value={exchange} onChange={setExchange} />
        {exchange ? (
          <>
            {taken.map((l) => (
              <Row
                key={l.key} icon="cube-outline" title={`${formatQuantity(l.quantity)}${l.unit ? ` ${l.unit}` : ''} x ${l.product_name}`} subtitle="Tap to remove"
                onPress={() => setTaken(taken.filter((x) => x.key !== l.key))}
              />
            ))}
            <Toggle label="Wholesale prices for new items" value={wholesale} onChange={setWholesale} />
            <Button title="Add an item" variant="secondary" onPress={() => setPicking(true)} />
            <AmountRow label="New items" amount={total} />
            <AmountRow label="Returned items" amount={-refund.payOut} />
            <AmountRow label={toPay < 0 ? 'Give back in cash' : 'Customer pays'} amount={Math.abs(toPay)} strong />
            {toPay > 0.005 ? <Choice label="Paid by" value={method} options={REFUND_METHODS} onChange={setMethod} /> : null}
            {toPay > 0.005 && method === 'bank_transfer' ? <Field label="Transfer reference" required value={reference} onChangeText={setReference} /> : null}
          </>
        ) : null}
      </Card>
      {picking ? <ProductPicker title="What does the customer take?" onClose={() => setPicking(false)} onPick={(p) => { setPicking(false); setPicked(p); }} /> : null}
      {picked ? <QuantitySheet title={picked.name} unit={picked.unit} initial="1" onSave={(quantity) => take(picked, quantity)} onClose={() => setPicked(null)} /> : null}
      <Message text={error} />
      <Button title={exchange ? 'Save exchange' : 'Save return'} onPress={save} busy={busy} />
    </Screen>
  );
}
