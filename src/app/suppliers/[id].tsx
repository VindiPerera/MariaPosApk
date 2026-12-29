import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { formatMoney } from '@/services/money';
import { clearCheque, getStatement, getSupplier, listPendingCheques, paySupplier } from '@/services/suppliers';
import { useReady, useUser } from '@/stores/app';
import { AmountRow } from '@/ui/AmountRow';
import { Body, Button, Card, Message, Row, Screen, useAction } from '@/ui/components';
import { confirm } from '@/ui/confirm';
import { EMPTY_PAYMENT, SupplierPaymentFields, toPayment } from '@/ui/SupplierPaymentFields';
import { useLoad } from '@/ui/useLoad';

export default function SupplierScreen() {
  const id = Number(useLocalSearchParams<{ id: string }>().id);
  const { db, settings } = useReady();
  const user = useUser();
  const [payment, setPayment] = useState(EMPTY_PAYMENT);
  const load = useCallback(async () => {
    const [supplier, statement, cheques] = await Promise.all([getSupplier(db, id), getStatement(db, id), listPendingCheques(db, id)]);
    if (!supplier) throw new Error('This supplier no longer exists.');
    return { supplier, statement, cheques };
  }, [db, id]);
  const { data, error: loadError, reload } = useLoad(load);
  const { busy, error, run } = useAction();
  const cheque = useAction();
  if (!data) return <Screen><Message text={loadError} /></Screen>;

  const { supplier, statement, cheques } = data;
  const money = (value: number) => formatMoney(value, settings);
  const pay = () => run(async () => {
    await paySupplier(db, user, id, toPayment(payment));
    setPayment(EMPTY_PAYMENT);
    reload();
  });
  return (
    <Screen>
      <Stack.Screen options={{ title: supplier.name }} />
      <Card>
        <AmountRow label="You owe" amount={supplier.owed} strong />
        {[supplier.contact_person, supplier.phone, supplier.email, supplier.address, supplier.notes].filter(Boolean).map((text, i) => <Body key={i}>{text}</Body>)}
      </Card>
      <Row icon="create-outline" title="Edit details" onPress={() => router.push(`/suppliers/edit/${id}`)} />
      {supplier.owed > 0 ? (
        <Card title="Pay this supplier">
          <SupplierPaymentFields value={payment} onChange={setPayment} amountLabel="Amount" hint={`Up to ${money(supplier.owed)}. The oldest delivery is paid first.`} />
          <Message text={error} />
          <Button title="Save payment" onPress={pay} busy={busy} />
        </Card>
      ) : null}
      {cheques.length ? (
        <Card title="Cheques not passed yet">
          {cheques.map((c) => (
            <Row
              key={c.id} icon="document-text-outline" title={money(c.amount)} subtitle={[`Date ${c.cheque_passing_date}`, c.notes, 'Tap when it has passed'].filter(Boolean).join('  •  ')}
              onPress={() => confirm('Has this cheque passed?', `${money(c.amount)}, ${c.cheque_passing_date}`, 'Yes, passed', () => void cheque.run(async () => {
                await clearCheque(db, user, c.id);
                reload();
              }))}
            />
          ))}
          <Message text={cheque.error} />
        </Card>
      ) : null}
      <Card title="Statement">
        {statement.length ? null : <Body>No deliveries yet.</Body>}
        {statement.map((s, i) => (s.batch_id ? (
          <Row
            key={i} icon="cube-outline" title={`Delivery  •  ${money(s.amount)}`} onPress={() => router.push(`/receiving/${s.batch_id}`)}
            subtitle={`${s.day}  •  ${s.reference}\nOwed after this: ${money(s.balance)}`}
          />
        ) : (
          <Body key={i}>Paid {money(-s.amount)}  •  {s.reference}{'\n'}{s.day}  •  Owed after this: {money(s.balance)}</Body>
        )))}
      </Card>
    </Screen>
  );
}
