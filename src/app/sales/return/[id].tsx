import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { formatQuantity, parseNumber, round6 } from '@/services/numbers';
import { getRefund, getReturnable, REFUND_METHODS, returnItems, type RefundMethod } from '@/services/returns';
import { useReady, useUser } from '@/stores/app';
import { AmountRow } from '@/ui/AmountRow';
import { Body, Button, Card, Choice, Field, Message, Screen, useAction } from '@/ui/components';
import { ShiftGate } from '@/ui/ShiftGate';
import { useLoad } from '@/ui/useLoad';

/** While someone is still typing, a half-written number counts as 0. */
const soFar = (text: string) => { try { return parseNumber(text, ''); } catch { return 0; } };

export default function ReturnScreen() {
  return <ShiftGate><ReturnItems /></ShiftGate>;
}

function ReturnItems() {
  const id = Number(useLocalSearchParams<{ id: string }>().id);
  const { db } = useReady();
  const user = useUser();
  const [typed, setTyped] = useState<Record<number, string>>({});
  const [method, setMethod] = useState<RefundMethod>('cash');
  const [reason, setReason] = useState('');
  const load = useCallback(() => getReturnable(db, id), [db, id]);
  const { data: bill, error: loadError } = useLoad(load);
  const { busy, error, run } = useAction();
  if (!bill) return <Screen><Message text={loadError} /></Screen>;

  const lines = bill.lines.map((line) => {
    const left = round6(line.sold - line.returned);
    return { ...line, left, quantity: Math.min(soFar(typed[line.sale_item_id] ?? ''), left) };
  });
  const refund = getRefund(bill, Object.fromEntries(lines.map((l) => [l.sale_item_id, l.quantity])));
  const save = () => run(async () => {
    const quantities = Object.fromEntries(lines.map((l) => [l.sale_item_id, parseNumber(typed[l.sale_item_id] ?? '', l.product_name)]));
    await returnItems(db, user, id, { quantities, method, reason });
    router.back();
  });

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
        <Choice label="Pay back by" value={method} options={REFUND_METHODS} onChange={setMethod} />
        <Field label="Reason" value={reason} onChangeText={setReason} />
        <Body>The items go back into stock. If they are damaged, remove them afterwards in Inventory, Adjust stock.</Body>
      </Card>
      <Card title="Exchange?"><Body>Save this return first. Then sell the new item as a normal bill, and settle the difference with the customer.</Body></Card>
      <Message text={error} />
      <Button title="Save return" onPress={save} busy={busy} />
    </Screen>
  );
}
