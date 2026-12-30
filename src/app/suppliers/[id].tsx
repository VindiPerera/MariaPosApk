import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { formatMoney } from '@/services/money';
import { clearCheque, getStatement, getSupplier, listPendingCheques, paySupplier } from '@/services/suppliers';
import { useReady, useUser } from '@/stores/app';
import { AmountRow } from '@/ui/AmountRow';
import { Body, Button, Card, Message, Field, Row, Screen, Toggle, useAction } from '@/ui/components';
import { confirm } from '@/ui/confirm';
import { EMPTY_PAYMENT, SupplierPaymentFields, toPayment } from '@/ui/SupplierPaymentFields';
import { HalfOrFull, useSplit } from '@/ui/SettleFields';
import { ShareTables } from '@/ui/ShareTables';
import { dayFromToday } from '@/ui/dates';
import { useLoad } from '@/ui/useLoad';

export default function SupplierScreen() {
  const id = Number(useLocalSearchParams<{ id: string }>().id);
  const { db, settings } = useReady();
  const user = useUser();
  const [payment, setPayment] = useState(EMPTY_PAYMENT);
  const [splitting, setSplitting] = useState(false);
  const split = useSplit();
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
    await paySupplier(db, user, id, splitting ? { ...toPayment({ ...payment, amount: '0' }), split: split.parts() } : toPayment(payment));
    split.clear();
    setSplitting(false);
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
          <Toggle label="Split payment" value={splitting} onChange={setSplitting} />
          {splitting ? (
            <>
              {split.fields}
              {split.usesCash ? <Toggle label="Cash taken from the drawer" value={payment.fromDrawer} onChange={(fromDrawer) => setPayment({ ...payment, fromDrawer })} /> : null}
              {split.usesCheque ? <Field label="Cheque date" required placeholder="YYYY-MM-DD" value={payment.chequeDate} onChangeText={(chequeDate) => setPayment({ ...payment, chequeDate })} /> : null}
              <Field label="Payment note (optional)" value={payment.notes} onChangeText={(notes) => setPayment({ ...payment, notes })} />
            </>
          ) : (
            <>
              <SupplierPaymentFields value={payment} onChange={setPayment} amountLabel="Amount" amountRequired hint={`Up to ${money(supplier.owed)}. The oldest delivery is paid first.`} />
              <HalfOrFull owed={supplier.owed} onChange={(amount) => setPayment({ ...payment, amount })} />
            </>
          )}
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
      {statement.length ? (
        <ShareTables
          title={`Statement ${supplier.name}`} period={dayFromToday()} load={async () => [{
            title: 'Statement', columns: [{ label: 'Day', kind: 'text' as const }, { label: 'Type', kind: 'text' as const }, { label: 'Reference', kind: 'text' as const }, { label: 'Amount', kind: 'money' as const }, { label: 'Owed after', kind: 'money' as const }],
            rows: statement.map((s) => [s.day, s.kind === 'delivery' ? 'Delivery' : 'Payment', s.reference, s.amount, s.balance]), total: ['You owe now', '', '', null, supplier.owed],
          }]}
        />
      ) : null}
    </Screen>
  );
}
