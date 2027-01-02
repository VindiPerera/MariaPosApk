import { router } from 'expo-router';
import { useState } from 'react';
import { Alert, Pressable, StyleSheet, View } from 'react-native';
import { billedPrice, PARCEL_FEE, CHARGE_LABELS, chargeFor, chargeKind, EXTRA_LABELS, getTotals, lineSubtotal, lowerQuantity, setLineDiscount, type Amount, type CartLine, type Extras } from '@/services/cart';
import { formatMoney } from '@/services/money';
import { formatQuantity, parseNumber, round6 } from '@/services/numbers';
import { can } from '@/services/permissions';
import type { DiscountType } from '@/services/products';
import { billHtml } from '@/services/receipt';
import { getProvisionalBill } from '@/services/sales';
import { useReady, useUser } from '@/stores/app';
import { useCart } from '@/stores/cart';
import { AmountRow } from '@/ui/AmountRow';
import { Body, Button, Card, Choice, Field, Message, Screen, Toggle, useAction } from '@/ui/components';
import { ApprovalSheet } from '@/ui/ApprovalSheet';
import { confirm } from '@/ui/confirm';
import { printReceipt } from '@/ui/print';
import { QuantitySheet } from '@/ui/QuantitySheet';
import { Sheet } from '@/ui/Sheet';
import { Text } from '@/ui/Text';
import { colors, space } from '@/ui/theme';
import { Totals } from '@/ui/Totals';
import { useKot } from '@/ui/useKot';

const DISCOUNTS = [
  { value: 'none', label: 'None' }, { value: 'percentage', label: 'Percent (%)' }, { value: 'fixed', label: 'Fixed amount' },
] as const;

export default function CartScreen() {
  const { db, settings } = useReady();
  const user = useUser();
  const cart = useCart();
  const kot = useKot();
  const action = useAction();
  const items = useAction({ everyTap: true });
  const { run } = action;
  const busy = action.busy || items.busy;
  const [editing, setEditing] = useState<CartLine | null>(null);
  const [discounting, setDiscounting] = useState<CartLine | 'bill' | null>(null);
  const orderType = settings.restaurant_mode === '1' ? cart.orderType : null;
  const { bill } = cart;
  const kind = bill ? null : chargeKind(settings, orderType);
  const charge = bill ? null : chargeFor(settings, orderType, cart);
  const totals = getTotals(cart.lines, settings, cart.billDiscount, charge, { extras: cart.extras });
  const mayDiscountBill = can(user, 'can_apply_bill_discount') || can(cart.approvedBy, 'can_apply_bill_discount');
  const mayDiscountItems = can(user, 'can_apply_item_discount') || can(cart.approvedBy, 'can_apply_item_discount');
  // Asks a manager first when this person may not give the discount
  const [typingExtras, setTypingExtras] = useState(false);
  const [charging, setCharging] = useState(false);
  const [asking, setAsking] = useState<CartLine | 'bill' | null>(null);
  const discount = (what: CartLine | 'bill') => ((what === 'bill' ? mayDiscountBill : mayDiscountItems) ? setDiscounting(what) : setAsking(what));

  const setQuantity = async (line: CartLine, quantity: number) => {
    const more = round6(quantity - line.quantity);
    if (more > 0) await cart.add({ id: line.product_id }, more, line);
    else await cart.change((lines) => lowerQuantity(lines, line.key, quantity));
  };
  const pay = () => {
    if (!kot.unsent) { router.push('/billing/pay'); return; }
    Alert.alert('Send to the kitchen first?', 'Some items have not been sent to the kitchen yet.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Skip', onPress: () => router.push('/billing/pay') },
      { text: 'Send', onPress: () => void run(async () => { await kot.send(); router.push('/billing/pay'); }) },
    ]);
  };
  const clear = () => confirm(
    bill ? `Close bill ${bill.invoice_number}?` : cart.table ? `Cancel the order of table ${cart.table.number}?` : 'Clear this bill?',
    bill ? 'The saved bill stays as it is. New items are not added.' : 'All items will be removed.', bill ? 'Close bill' : 'Remove all',
    () => void run(async () => { await cart.change(() => []); cart.reset(); router.back(); }));
  const provisional = () => run(async () => {
    await printReceipt(billHtml(await getProvisionalBill(db, user, settings, { ...cart, orderType }), settings), settings);
  });

  if (!cart.lines.length && !bill) return <Screen><Message kind="info" text="The bill is empty." /></Screen>;
  return (
    <Screen>
      {bill ? (
        <Card title={`Bill ${bill.invoice_number}`}>
          {bill.items.map((i, n) => <Body key={n}>{formatQuantity(i.quantity)}{i.unit ? ` ${i.unit}` : ''} x {i.product_name}  •  {formatMoney(i.subtotal, settings)}</Body>)}
          <AmountRow label="Paid before" amount={bill.total} strong />
          <Body>These items are saved and cannot be changed here. New items are below.</Body>
        </Card>
      ) : null}
      {cart.lines.map((line) => (
        <Card key={line.key}>
          <View style={styles.between}>
            <Text style={styles.name}>{line.product_name}</Text>
            <Text style={styles.name}>{formatMoney(lineSubtotal(line), settings)}</Text>
          </View>
          <Text style={styles.detail}>
            {formatMoney(billedPrice(line), settings)}{line.unit ? ` per ${line.unit}` : ''}
            {line.discount_amount > 0 ? `  •  ${formatMoney(line.discount_amount, settings)} off each` : ''}
            {kot.enabled && line.kot_sent_qty > 0 ? `  •  ${formatQuantity(line.kot_sent_qty)} sent to the kitchen` : ''}
          </Text>
          <View style={styles.buttons}>
            {line.unit === null ? <Step label="−" name="Less" onPress={() => void items.run(() => cart.change((lines) => lowerQuantity(lines, line.key, (lines.find((l) => l.key === line.key)?.quantity ?? 1) - 1)))} /> : null}
            <Step label={`${formatQuantity(line.quantity)}${line.unit ? ` ${line.unit}` : ''}`} name="Change the quantity" onPress={() => setEditing(line)} />
            {line.unit === null ? <Step label="+" name="More" onPress={() => void items.run(() => cart.add({ id: line.product_id }, 1, line))} /> : null}
            <Step label="Discount" onPress={() => discount(line)} />
            <Step label="Remove" onPress={() => void items.run(() => setQuantity(line, 0))} />
          </View>
          <Toggle
            label={`Pack to take home (+${formatMoney(PARCEL_FEE, settings)} each)`} value={line.is_parcel}
            onChange={(is_parcel) => void items.run(() => cart.change((lines) => lines.map((l) => (l.key === line.key ? { ...l, is_parcel } : l))))}
          />
        </Card>
      ))}
      <Card>
        <Totals totals={totals} chargeLabel={charge ? CHARGE_LABELS[charge.kind] : ''} />
        {bill ? <AmountRow label="New bill total" amount={bill.total + totals.total} strong /> : (
          <>
            <Button title={cart.billDiscount ? 'Change bill discount' : 'Bill discount'} variant="secondary" onPress={() => discount('bill')} />
            <Button title="Table Bill / Counter Bill" variant="secondary" onPress={() => setTypingExtras(true)} />
          </>
        )}
        {mayDiscountBill && kind ? (
          <>
            <Toggle
              label={CHARGE_LABELS[kind]} value={!!charge}
              onChange={(on) => {
                cart.set({ waiveCharge: !on });
                if (on && !chargeFor(settings, orderType, { customCharge: cart.customCharge })) setCharging(true);
              }}
            />
            <Button title={`Change the ${CHARGE_LABELS[kind].toLowerCase()}`} variant="secondary" onPress={() => setCharging(true)} />
          </>
        ) : null}
      </Card>
      <Message text={action.error || items.error} />
      {kot.enabled ? <Button title="Send to kitchen" variant="secondary" onPress={() => void run(kot.send)} busy={busy} disabled={!kot.unsent} /> : null}
      {orderType && !bill ? <Button title="Print bill before payment" variant="secondary" onPress={provisional} disabled={busy} /> : null}
      <Button title={`Pay ${formatMoney(totals.total, settings)}`} onPress={pay} disabled={busy || !cart.lines.length} />
      {bill || cart.table ? null : <Button title="Hold this bill" variant="secondary" onPress={() => void run(async () => { await cart.hold(totals.total); router.back(); })} disabled={busy || !cart.lines.length} />}
      <Button title={bill ? 'Close without adding' : cart.table ? 'Cancel table order' : 'Clear bill'} variant="danger" onPress={clear} disabled={busy} />

      {asking ? (
        <ApprovalSheet
          permission={asking === 'bill' ? 'can_apply_bill_discount' : 'can_apply_item_discount'}
          reason={asking === 'bill' ? 'Discount on the bill' : `Discount on ${asking.product_name}`}
          onApproved={(approvedBy) => { cart.set({ approvedBy }); setDiscounting(asking); setAsking(null); }} onClose={() => setAsking(null)}
        />
      ) : null}
      {editing ? (
        <QuantitySheet
          title={editing.product_name} unit={editing.unit} unitPrice={billedPrice(editing) - editing.discount_amount} initial={formatQuantity(editing.quantity)}
          onSave={async (quantity) => {
            if (editing.unit === null && !Number.isInteger(quantity)) throw new Error('This product is sold in whole numbers.');
            await setQuantity(editing, quantity);
          }}
          onClose={() => setEditing(null)}
        />
      ) : null}
      {charging && kind ? (
        <ChargeSheet
          title={CHARGE_LABELS[kind]} onClose={() => setCharging(false)}
          initial={charge ?? { type: settings[`${kind}_charge_type`] === 'pct' ? 'pct' : 'flat', value: Number(settings[`${kind}_charge_value`]) || 0 }}
          onSave={(customCharge) => cart.set({ customCharge, waiveCharge: !customCharge.value })}
        />
      ) : null}
      {typingExtras ? <ExtrasSheet initial={cart.extras} onSave={(extras) => cart.set({ extras })} onClose={() => setTypingExtras(false)} /> : null}
      {discounting === 'bill' ? (
        <DiscountSheet
          title="Bill discount" onClose={() => setDiscounting(null)}
          initial={cart.billDiscount ? { type: cart.billDiscount.type === 'pct' ? 'percentage' : 'fixed', value: cart.billDiscount.value } : { type: 'none', value: 0 }}
          onSave={async (type, value) => {
            if (type === 'percentage' && value > 100) throw new Error('The discount cannot be more than 100%.');
            const billDiscount: Amount | null = type === 'none' || !value ? null : { type: type === 'percentage' ? 'pct' : 'flat', value };
            cart.set({ billDiscount });
          }}
        />
      ) : discounting ? (
        <DiscountSheet
          title={`Discount on each ${discounting.product_name}`} onClose={() => setDiscounting(null)}
          initial={{ type: discounting.discount_type, value: discounting.discount_value }}
          onSave={(type, value) => cart.change((lines) => setLineDiscount(lines, discounting.key, type, value))}
        />
      ) : null}
    </Screen>
  );
}

function ChargeSheet({ title, initial, onSave, onClose }: { title: string; initial: Amount; onSave: (charge: Amount) => void; onClose: () => void }) {
  const [type, setType] = useState(initial.type);
  const [value, setValue] = useState(initial.value ? String(initial.value) : '');
  const { error, run } = useAction();
  return (
    <Sheet title={title} onClose={onClose}>
      <Body>Only for this bill. The next one uses the charge from Settings again.</Body>
      <Choice label="Type" value={type} options={[{ value: 'pct', label: 'Percent (%)' }, { value: 'flat', label: 'Fixed amount' }]} onChange={setType} />
      <Field label={type === 'pct' ? 'Percent' : 'Amount'} value={value} onChangeText={setValue} keyboardType="decimal-pad" />
      <Message text={error} />
      <Button
        title="Save"
        onPress={() => run(async () => {
          const number = parseNumber(value, title);
          if (type === 'pct' && number > 100) throw new Error('The charge cannot be more than 100%.');
          onSave({ type, value: number });
          onClose();
        })}
      />
    </Sheet>
  );
}

function ExtrasSheet({ initial, onSave, onClose }: { initial: Extras; onSave: (extras: Extras) => void; onClose: () => void }) {
  const [table, setTable] = useState(initial.table ? String(initial.table) : '');
  const [counter, setCounter] = useState(initial.counter ? String(initial.counter) : '');
  const { error, run } = useAction();
  return (
    <Sheet title="Table Bill / Counter Bill" onClose={onClose}>
      <Body>These amounts are printed after the items and added to the total.</Body>
      <Field label={EXTRA_LABELS.table} value={table} onChangeText={setTable} keyboardType="decimal-pad" />
      <Field label={EXTRA_LABELS.counter} value={counter} onChangeText={setCounter} keyboardType="decimal-pad" />
      <Message text={error} />
      <Button title="Save" onPress={() => run(async () => { onSave({ table: parseNumber(table, EXTRA_LABELS.table), counter: parseNumber(counter, EXTRA_LABELS.counter) }); onClose(); })} />
    </Sheet>
  );
}

function DiscountSheet({ title, initial, onSave, onClose }: {
  title: string;
  initial: { type: DiscountType; value: number };
  onSave: (type: DiscountType, value: number) => Promise<void>;
  onClose: () => void;
}) {
  const [type, setType] = useState<DiscountType>(initial.type);
  const [value, setValue] = useState(initial.value ? String(initial.value) : '');
  const action = useAction();
  const items = useAction({ everyTap: true });
  const { run } = action;
  const busy = action.busy || items.busy;
  return (
    <Sheet title={title} onClose={onClose}>
      <Choice label="Discount" value={type} options={DISCOUNTS} onChange={setType} />
      {type === 'none' ? null : <Field label={type === 'percentage' ? 'Percent' : 'Amount'} value={value} onChangeText={setValue} keyboardType="decimal-pad" />}
      <Message text={action.error || items.error} />
      <Button title="Save" busy={busy} onPress={() => run(async () => { await onSave(type, type === 'none' ? 0 : parseNumber(value, 'Discount')); onClose(); })} />
    </Sheet>
  );
}

const Step = ({ label, name, onPress }: { label: string; name?: string; onPress: () => void }) => (
  <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={name ?? label} style={({ pressed }) => [styles.step, pressed && { opacity: 0.6 }]}>
    <Text style={styles.stepText}>{label}</Text>
  </Pressable>
);

const styles = StyleSheet.create({
  between: { flexDirection: 'row', justifyContent: 'space-between', gap: space.md },
  name: { fontSize: 16, fontWeight: '600', color: colors.text, flexShrink: 1 },
  detail: { fontSize: 13, color: colors.textMuted },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  step: {
    minWidth: 48, minHeight: 44, paddingHorizontal: 12, borderRadius: 10, borderWidth: 1.5, borderColor: colors.inputBorder,
    alignItems: 'center', justifyContent: 'center',
  },
  stepText: { fontSize: 16, fontWeight: '600', color: colors.text },
});
