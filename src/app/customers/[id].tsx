import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { deleteCustomer, getCustomer, listCustomerBills, listPoints, saveCustomer, type CustomerInput } from '@/services/customers';
import { formatMoney } from '@/services/money';
import { can } from '@/services/permissions';
import { PAYMENT_LABELS, type PaymentMethod } from '@/services/sales';
import { useReady, useUser } from '@/stores/app';
import { AmountRow } from '@/ui/AmountRow';
import { Body, Button, Card, Field, Message, Row, Screen, useAction } from '@/ui/components';
import { confirm } from '@/ui/confirm';
import { LimitNotice } from '@/ui/LimitNotice';
import { useLoad } from '@/ui/useLoad';

const EMPTY: CustomerInput = { name: '', phone: '', email: '', address: '', notes: '' };
const PAGE = 20;

export default function CustomerScreen() {
  const { id: param } = useLocalSearchParams<{ id: string }>();
  const id = param === 'new' ? undefined : Number(param);
  const { db, settings } = useReady();
  const user = useUser();
  const [typed, setTyped] = useState<Partial<CustomerInput>>({});
  const [limit, setLimit] = useState(PAGE);
  const load = useCallback(async () => {
    if (!id) return null;
    const [customer, bills, points] = await Promise.all([getCustomer(db, id, user.salesLimit), listCustomerBills(db, id, limit, user.salesLimit), listPoints(db, id)]);
    if (!customer) throw new Error('This customer no longer exists.');
    return { customer, bills, points };
  }, [db, id, limit, user.salesLimit]);
  const { data, error: loadError } = useLoad(load);
  const { busy, error, run } = useAction();
  if (id && !data) return <Screen><Message text={loadError} /></Screen>;

  const customer = data?.customer;
  const { name, phone, email, address, notes } = { ...(customer ?? EMPTY), ...typed };
  const form: CustomerInput = { name, phone, email, address, notes };
  const bind = (key: keyof CustomerInput) => ({ value: form[key], onChangeText: (value: string) => setTyped({ ...typed, [key]: value }) });
  const save = () => run(async () => { await saveCustomer(db, user, form, id); router.back(); });
  const remove = () => confirm('Delete this customer?', customer?.name ?? '', 'Delete', () => void run(async () => {
    if (id) await deleteCustomer(db, user, id);
    router.back();
  }));

  return (
    <Screen>
      <Stack.Screen options={{ title: id ? 'Customer' : 'Add customer' }} />
      {customer ? (
        <Card title="Summary">
          <LimitNotice />
          <AmountRow label={`${customer.bills} bill(s), after returns`} amount={customer.spent} />
          <AmountRow label="Still owes" amount={customer.owed} strong />
          {settings.loyalty_enabled === '1' ? <Body>Points: {customer.points}</Body> : null}
        </Card>
      ) : null}
      {customer && can(user, 'can_access_credit') ? (
        <Row icon="card-outline" title="Credit and payments" onPress={() => router.push(`/credit/${customer.id}`)} />
      ) : null}
      <Card title="Details">
        <Field label="Name" required {...bind('name')} />
        <Field label="Phone" keyboardType="phone-pad" {...bind('phone')} />
        <Field label="Email (optional)" keyboardType="email-address" autoCapitalize="none" {...bind('email')} />
        <Field label="Address (optional)" multiline {...bind('address')} />
        <Field label="Notes (optional)" multiline {...bind('notes')} />
        <Message text={error} />
        <Button title="Save" onPress={save} busy={busy} />
      </Card>
      {data?.points.length ? (
        <Card title="Points history">
          {data.points.map((p, i) => <Body key={i}>{p.points >= 0 ? '+' : '−'}{Math.abs(Math.round(p.points * 100) / 100)}  •  {p.created_at.slice(0, 16)}{p.note ? `  •  ${p.note}` : ''}</Body>)}
        </Card>
      ) : null}
      {data?.bills.map((b) => (
        <Row
          key={b.id} icon="receipt-outline" title={formatMoney(b.total_amount, settings)} onPress={() => router.push(`/billing/bill/${b.id}?copy=1`)}
          subtitle={[b.invoice_number, b.sale_date, PAYMENT_LABELS[b.payment_method as PaymentMethod]].join('  •  ')}
        />
      ))}
      {data && data.bills.length >= limit ? <Button title="Show more bills" variant="secondary" onPress={() => setLimit(limit + PAGE)} /> : null}
      {customer && !customer.bills ? <Button title="Delete customer" variant="danger" onPress={remove} disabled={busy} /> : null}
    </Screen>
  );
}
