import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { getCredit, getCustomer, takeCreditPayment } from '@/services/customers';
import { formatMoney } from '@/services/money';
import { parseNumber } from '@/services/numbers';
import { creditHtml } from '@/services/receipt';
import { SETTLE_METHODS, type SettleMethod } from '@/services/settlement';
import { reminderText, sendCreditReminder, sendPaymentSms } from '@/services/sms';
import { canSms, hasOwnSms } from '@/services/smsMessages';
import { useApp, useReady, useUser } from '@/stores/app';
import { AmountRow } from '@/ui/AmountRow';
import { Body, Button, Card, Choice, Field, Message, Row, Screen, useAction } from '@/ui/components';
import { confirm } from '@/ui/confirm';
import { printReceipt, shareHtml } from '@/ui/print';
import { HalfOrFull, useSplit } from '@/ui/SettleFields';
import { ShiftGate } from '@/ui/ShiftGate';
import { useLoad } from '@/ui/useLoad';

export default function CustomerCreditScreen() {
  return <ShiftGate><Credit /></ShiftGate>;
}

function Credit() {
  const id = Number(useLocalSearchParams<{ id: string }>().id);
  const { db, settings } = useReady();
  const user = useUser();
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState<SettleMethod | 'split'>('cash');
  const split = useSplit();
  const [notes, setNotes] = useState('');
  const [bill, setBill] = useState('');
  const load = useCallback(async () => {
    const [customer, credit] = await Promise.all([getCustomer(db, id), getCredit(db, id)]);
    if (!customer) throw new Error('This customer no longer exists.');
    return { customer, credit };
  }, [db, id]);
  const { data, error: loadError, reload } = useLoad(load);
  const { busy, error, run } = useAction();
  const printing = useAction();
  const sms = useAction();
  const [sent, setSent] = useState(false);
  const receipt = useAction();
  const [texted, setTexted] = useState<Awaited<ReturnType<typeof sendPaymentSms>>>('none');
  const reloadApp = useApp((s) => s.reload);
  if (!data) return <Screen><Message text={loadError} /></Screen>;

  const { customer, credit } = data;
  const money = (value: number) => formatMoney(value, settings);
  const owed = credit.bills.find((b) => String(b.id) === bill)?.remaining ?? credit.owed;
  const save = () => run(async () => {
    await takeCreditPayment(db, user, id, {
      ...(method === 'split' ? { amount: 0, method: 'cash' as const, split: split.parts() } : { amount: parseNumber(amount, 'Amount', 999_999_999), method }),
      notes, billId: Number(bill) || undefined,
    });
    setAmount('');
    split.clear();
    setNotes('');
    setBill('');
    reload();
    // The payment is saved. An SMS that cannot be sent must not look like a payment that failed.
    void receipt.run(async () => {
      setTexted('none');
      const way = method === 'split' ? 'Split' : SETTLE_METHODS.find((m) => m.value === method)!.label;
      setTexted(await sendPaymentSms(db, id, { before: credit.bills, method: way }, settings));
      await reloadApp();
    });
  });
  const remind = () => confirm('Send a reminder by SMS?', `To ${customer.phone}:\n\n${reminderText(customer.name, credit.owed, settings)}`, 'Send', () => void sms.run(async () => {
    setSent(false);
    await sendCreditReminder(db, user, id, settings);
    setSent(true);
    await reloadApp();
  }));
  const html = () => creditHtml(customer, credit, settings);

  return (
    <Screen>
      <Stack.Screen options={{ title: customer.name }} />
      <Card><AmountRow label="Still owes" amount={credit.owed} strong /></Card>
      {receipt.error ? <Message text={`The payment is saved, but no SMS was sent. ${receipt.error}`} /> : null}
      {texted === 'none' ? null : <Message kind="info" text={texted === 'sent' ? 'The payment is saved, and the customer got an SMS.' : 'The payment is saved. The SMS could not be sent yet, and is tried again automatically.'} />}
      {credit.bills.length ? (
        <Card title="Take a payment">
          <Choice
            label="For" value={bill} onChange={setBill}
            options={[{ value: '', label: 'All bills, oldest first' }, ...credit.bills.map((b) => ({ value: String(b.id), label: b.invoice_number }))]}
          />
          <Choice label="Paid by" value={method} options={[...SETTLE_METHODS, { value: 'split', label: 'Split payment' }]} onChange={setMethod} />
          {method === 'split' ? split.fields : (
            <>
              <Field label="Amount" required hint={`Up to ${money(owed)}`} value={amount} onChangeText={setAmount} keyboardType="decimal-pad" />
              <HalfOrFull owed={owed} onChange={setAmount} />
            </>
          )}
          <Field label="Note (optional)" value={notes} onChangeText={setNotes} />
          <Message text={error} />
          <Button title="Save payment" onPress={save} busy={busy} />
        </Card>
      ) : null}
      {credit.bills.map((b) => (
        <Row
          key={b.id} icon="receipt-outline" title={`${b.invoice_number}  •  ${money(b.remaining)} left`} onPress={() => router.push(`/billing/bill/${b.sale_id}?copy=1`)}
          subtitle={`${b.created_at.slice(0, 10)}  •  Bill ${money(b.total_amount)}  •  Paid ${money(b.paid_amount)}`}
        />
      ))}
      {credit.payments.length ? (
        <Card title="Payments">
          {credit.payments.map((p) => (
            <Body key={p.id}>{money(p.amount)}  •  {SETTLE_METHODS.find((m) => m.value === p.payment_method)?.label ?? p.payment_method}  •  {p.invoice_number}{'\n'}{[p.payment_date, p.cashier, p.notes].filter(Boolean).join('  •  ')}</Body>
          ))}
        </Card>
      ) : null}
      {canSms(settings) && customer.phone && credit.owed > 0 ? (
        <>
          <Message text={sms.error} />
          {sent ? <Message kind="info" text="The reminder was sent." /> : null}
          <Button title={hasOwnSms(settings) ? 'Send SMS reminder' : `Send SMS reminder (${settings.sms_credits_remaining} left)`} variant="secondary" busy={sms.busy} onPress={remind} />
        </>
      ) : null}
      <Message text={printing.error} />
      <Button title="Print statement" variant="secondary" busy={printing.busy} onPress={() => printing.run(async () => { await printReceipt(html(), settings); })} />
      <Button title="Share statement" variant="secondary" disabled={printing.busy} onPress={() => printing.run(() => shareHtml(html(), settings, credit.bills.length + Math.min(credit.payments.length, 10)))} />
    </Screen>
  );
}
