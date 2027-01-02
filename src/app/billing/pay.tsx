import { router } from 'expo-router';
import { useCallback, useState } from 'react';
import { CHARGE_LABELS, chargeFor, getTotals, type Amount } from '@/services/cart';
import { getCustomerId, searchCustomers } from '@/services/customers';
import { findPromo, getPoints, pointsValue } from '@/services/loyalty';
import { formatMoney } from '@/services/money';
import { parseNumber } from '@/services/numbers';
import { addToBill, checkout, getBill, PAYMENT_LABELS, SPLIT_METHODS, type Payment, type PaymentMethod, type SplitMethod } from '@/services/sales';
import { sendWaitingSms } from '@/services/sms';
import { hasOwnSms } from '@/services/smsMessages';
import { useReady, useUser } from '@/stores/app';
import { useCart } from '@/stores/cart';
import { syncSoon } from '@/stores/sync';
import { AmountRow } from '@/ui/AmountRow';
import { Body, Button, Card, Choice, Field, Message, Row, Screen, useAction } from '@/ui/components';
import { dayFromToday } from '@/ui/dates';
import { finishSale } from '@/ui/print';
import { Totals } from '@/ui/Totals';
import { useLoad } from '@/ui/useLoad';

const METHODS = (Object.keys(PAYMENT_LABELS) as PaymentMethod[]).map((value) => ({ value, label: PAYMENT_LABELS[value] }));
/** While someone is still typing, a half-written number counts as 0. */
const soFar = (text: string) => { try { return parseNumber(text, ''); } catch { return 0; } };

export default function PayScreen() {
  const { db, settings, license } = useReady();
  const user = useUser();
  const cart = useCart();
  const { busy, error, run } = useAction();
  const [method, setMethod] = useState<PaymentMethod>('cash');
  const [received, setReceived] = useState('');
  const [reference, setReference] = useState('');
  const [cheque, setCheque] = useState({ number: '', bank: '', date: dayFromToday() });
  const [split, setSplit] = useState<Record<SplitMethod, string>>({ cash: '', card: '', bank_transfer: '', cheque: '' });
  const [code, setCode] = useState('');
  const [promo, setPromo] = useState<(Amount & { code: string }) | null>(null);
  const promoAction = useAction();
  const [points, setPoints] = useState('');
  const { customer } = cart;
  const typed = customer.phone || customer.name;
  const load = useCallback(async () => (typed.trim().length < 2 ? [] : searchCustomers(db, typed, 5)), [db, typed]);
  const { data: found } = useLoad(load);
  const loyalty = settings.loyalty_enabled === '1';
  const loadPoints = useCallback(async () => {
    const id = loyalty && customer.name.trim() ? await getCustomerId(db, customer.name, customer.phone) : null;
    return id ? getPoints(db, id) : 0;
  }, [db, loyalty, customer.name, customer.phone]);
  const balance = useLoad(loadPoints).data ?? 0;
  // Points belong to one customer, so choosing someone else puts them aside
  const usedPoints = balance > 0 ? Math.min(soFar(points), balance) : 0;

  const orderType = settings.restaurant_mode === '1' ? cart.orderType : null;
  const { bill } = cart;
  const charge = bill ? null : chargeFor(settings, orderType, cart);
  const totals = getTotals(cart.lines, settings, cart.billDiscount, charge, { promo, points: pointsValue(usedPoints, settings), extras: cart.extras });
  const paid = method === 'split_payment' ? SPLIT_METHODS.reduce((sum, m) => sum + soFar(split[m]), 0) : soFar(received);
  const difference = paid - totals.total;

  const payment = (): Payment => {
    switch (method) {
      case 'cash': return { method, received: received.trim() ? parseNumber(received, 'Cash received', 99_999_999) : totals.total };
      case 'bank_transfer': return { method, reference };
      case 'cheque': return { method, ...cheque };
      case 'split_payment': return {
        method, amounts: Object.fromEntries(SPLIT_METHODS.map((m) => [m, parseNumber(split[m], PAYMENT_LABELS[m], 99_999_999)])),
      };
      default: return { method };
    }
  };
  const save = () => run(async () => {
    const saleId = await cart.alone(async () => {
      if (useCart.getState().lines !== cart.lines) throw new Error('A waiter just added to this order. Check the new total.');
      if (bill) {
        await addToBill(db, user, settings, { saleId: bill.id, lines: cart.lines, payment: payment(), approvedBy: cart.approvedBy });
        cart.reset();
        return bill.id;
      }
      const id = await checkout(db, user, settings, {
        ...cart, orderType, promoCode: promo?.code, points: balance > 0 ? parseNumber(points, 'Points') : 0, payment: payment(),
      });
      cart.reset();
      return id;
    });
    syncSoon();
    void sendWaitingSms(db).catch(() => undefined);
    router.dismissTo('/billing');
    router.push(`/billing/bill/${saleId}`);
    const saved = await getBill(db, saleId);
    if (saved) void finishSale(saved, settings);
  });

  if (!cart.lines.length && !busy) return <Screen><Message kind="info" text="The bill is empty." /></Screen>;
  return (
    <Screen>
      {bill ? (
        <Card title={`Adding to bill ${bill.invoice_number}`}>
          <AmountRow label="Paid before" amount={bill.total} />
          <AmountRow label="To pay now" amount={totals.total} strong />
          <AmountRow label="New bill total" amount={bill.total + totals.total} />
        </Card>
      ) : null}
      <Card><Totals totals={totals} chargeLabel={charge ? CHARGE_LABELS[charge.kind] : ''} /></Card>
      <Card title="Payment">
        <Choice label="Method" value={method} options={bill ? METHODS.filter((m) => m.value !== 'credit' && m.value !== 'split_payment') : METHODS} onChange={setMethod} />
        {method === 'cash' ? (
          <Field label="Cash received" hint="Leave empty for the exact amount" value={received} onChangeText={setReceived} keyboardType="decimal-pad" />
        ) : null}
        {method === 'bank_transfer' ? <Field label="Transfer reference" required value={reference} onChangeText={setReference} /> : null}
        {method === 'cheque' ? (
          <>
            <Field label="Cheque number" required value={cheque.number} onChangeText={(number) => setCheque({ ...cheque, number })} />
            <Field label="Bank" required value={cheque.bank} onChangeText={(bank) => setCheque({ ...cheque, bank })} />
            <Field label="Cheque date" value={cheque.date} onChangeText={(date) => setCheque({ ...cheque, date })} />
          </>
        ) : null}
        {method === 'split_payment' ? SPLIT_METHODS.map((m) => (
          <Field key={m} label={PAYMENT_LABELS[m]} value={split[m]} onChangeText={(text) => setSplit({ ...split, [m]: text })} keyboardType="decimal-pad" />
        )) : null}
        {(method === 'cash' && received.trim()) || method === 'split_payment' ? (
          <Body>{difference >= 0 ? 'Change' : 'Still to pay'}: {formatMoney(Math.abs(difference), settings)}</Body>
        ) : null}
      </Card>
      {bill ? null : <Card title={method === 'credit' ? 'Customer (needed for credit)' : 'Customer (optional)'}>
        <Field label="Phone" value={customer.phone} onChangeText={(phone) => cart.set({ customer: { ...customer, phone } })} keyboardType="phone-pad" />
        <Field label="Name" required={method === 'credit'} value={customer.name} onChangeText={(name) => cart.set({ customer: { ...customer, name } })} />
        {found?.filter((c) => c.name !== customer.name || (c.phone ?? '') !== customer.phone).map((c) => (
          <Row key={c.id} icon="person-outline" title={c.name} subtitle={c.phone ?? ''} onPress={() => cart.set({ customer: { name: c.name, phone: c.phone ?? '' } })} />
        ))}
        {!customer.phone.trim() || settings.sms_bill_enabled !== '1' ? null : hasOwnSms(settings) ? <Message kind="info" text="The bill is also sent by SMS." /> : settings.sms_enabled === '1' && license.kind === 'license' ? (
          <Message kind="info" text={Number(settings.sms_credits_remaining) > 0
            ? `The bill is also sent by SMS (${settings.sms_credits_remaining} left).` : 'No SMS left, so the bill will not be sent by SMS.'} />
        ) : null}
        {balance > 0 ? (
          <Field
            label="Use points" value={points} onChangeText={setPoints} keyboardType="decimal-pad"
            hint={`Has ${balance} points, worth ${formatMoney(pointsValue(balance, settings), settings)}`}
          />
        ) : null}
      </Card>}
      {bill ? null : <Card title="Promo code (optional)">
        {promo ? (
          <>
            <Body>{promo.code}: {promo.type === 'pct' ? `${promo.value}%` : formatMoney(promo.value, settings)} off</Body>
            <Button title="Remove code" variant="secondary" onPress={() => { setPromo(null); setCode(''); }} />
          </>
        ) : (
          <>
            <Field label="Code" value={code} onChangeText={setCode} autoCapitalize="characters" autoCorrect={false} />
            <Message text={promoAction.error} />
            <Button
              title="Use code" variant="secondary" busy={promoAction.busy} disabled={!code.trim()}
              onPress={() => promoAction.run(async () => { setPromo({ ...(await findPromo(db, code)), code: code.trim().toUpperCase() }); })}
            />
          </>
        )}
      </Card>}
      <Message text={error} />
      <Button title={bill ? 'Save and finish' : 'Finish sale'} onPress={save} busy={busy} />
    </Screen>
  );
}
