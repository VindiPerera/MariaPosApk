import { router } from 'expo-router';
import { useCallback, useState } from 'react';
import { formatMoney } from '@/services/money';
import { formatQuantity, parseNumber } from '@/services/numbers';
import { searchStockItems, type StockItem } from '@/services/products';
import { toMoney } from '@/services/settlement';
import { listSuppliers, receiveStock, type ReceiveLine } from '@/services/suppliers';
import { useReady, useUser } from '@/stores/app';
import { useDelivery } from '@/stores/delivery';
import { AmountRow } from '@/ui/AmountRow';
import { BarcodeScanner } from '@/ui/BarcodeScanner';
import { Button, Card, Choice, Field, Message, Row, Screen, useAction } from '@/ui/components';
import { confirm } from '@/ui/confirm';
import { dayFromToday } from '@/ui/dates';
import { Sheet } from '@/ui/Sheet';
import { EMPTY_PAYMENT, SupplierPaymentFields, toPayment } from '@/ui/SupplierPaymentFields';
import { useLoad } from '@/ui/useLoad';

export default function ReceiveScreen() {
  const { db, settings } = useReady();
  const user = useUser();
  const { supplier, lines, location, set, reset } = useDelivery();
  const [supplierSearch, setSupplierSearch] = useState('');
  const [search, setSearch] = useState('');
  const [scanning, setScanning] = useState(false);
  /** The line in the sheet. `at` is its place in the list, or -1 for a new line. */
  const [editing, setEditing] = useState<{ line: ReceiveLine; at: number } | null>(null);
  const [date, setDate] = useState(dayFromToday());
  const [reference, setReference] = useState('');
  const [notes, setNotes] = useState('');
  const [payment, setPayment] = useState(EMPTY_PAYMENT);
  const { busy, error, run } = useAction();
  const suppliers = useLoad(useCallback(() => listSuppliers(db, supplierSearch), [db, supplierSearch]));
  const products = useLoad(useCallback(async () => (search.trim() ? searchStockItems(db, search, 8) : null), [db, search]));

  const total = toMoney(lines.reduce((sum, l) => sum + toMoney(l.quantity * l.unitCost), 0));
  const pick = (p: StockItem) => setEditing({
    at: -1, line: { productId: p.id, name: p.name, quantity: 0, unitCost: p.cost, unitPrice: p.price, lot: '', expiry: '' },
  });
  const save = () => run(async () => {
    if (!supplier) throw new Error('Choose a supplier.');
    const id = await receiveStock(db, user, {
      supplierId: supplier.id, lines, receivedOn: date.trim(), reference, notes, payment: toPayment(payment), location,
    });
    reset();
    router.replace(`/receiving/${id}`);
  });

  return (
    <Screen>
      {supplier ? (
        <Row icon="business-outline" title={supplier.name} subtitle="Tap to change" onPress={() => set({ supplier: null })} />
      ) : (
        <Card title="Supplier">
          <Field label="Search supplier" value={supplierSearch} onChangeText={setSupplierSearch} autoCorrect={false} />
          {suppliers.data?.slice(0, 8).map((s) => <Row key={s.id} title={s.name} subtitle={s.phone} onPress={() => set({ supplier: { id: s.id, name: s.name } })} />)}
          <Message text={suppliers.error} />
          <Button title="Add supplier" variant="secondary" onPress={() => router.push('/suppliers/edit/new')} />
        </Card>
      )}
      <Card title="Receive into">
        <Choice label="Receive into" value={location} options={[{ value: 'warehouse', label: 'Store' }, { value: 'shop', label: 'Shop (direct)' }]} onChange={(value) => set({ location: value })} />
        <Message
          kind="info" text={location === 'shop' ? 'The goods can be sold at once.'
            : 'The goods can be sold after you transfer them from the Store to the shop. Until then the shop’s stock and selling price stay the same.'}
        />
      </Card>
      <Card title="Add products">
        <Field label="Search name or barcode" value={search} onChangeText={setSearch} autoCorrect={false} />
        <Button title="Scan barcode" variant="secondary" onPress={() => setScanning(true)} />
        {products.data?.map((p) => (
          <Row key={p.id} title={p.name} subtitle={`${formatQuantity(p.stock)} ${p.unit ?? ''} in stock`} onPress={() => pick(p)} />
        ))}
        {products.data && !products.data.length ? <Message kind="info" text="Nothing found. Add the product under Inventory first." /> : null}
        <Message text={products.error} />
      </Card>
      {lines.map((l, at) => (
        <Row
          key={at} icon="cube-outline" title={l.name} onPress={() => setEditing({ line: l, at })}
          subtitle={[`${formatQuantity(l.quantity)} x ${formatMoney(l.unitCost, settings)} = ${formatMoney(l.quantity * l.unitCost, settings)}`,
            `Sells at ${formatMoney(l.unitPrice, settings)}`, l.lot && `Lot ${l.lot}`, l.expiry && `Expires ${l.expiry}`].filter(Boolean).join('  •  ')}
        />
      ))}
      <Card title="Delivery">
        <AmountRow label={`Total of ${lines.length} item(s)`} amount={total} strong />
        <Field label="Received on" required placeholder="YYYY-MM-DD" value={date} onChangeText={setDate} />
        <Field label="Supplier bill number (optional)" value={reference} onChangeText={setReference} />
        <Field label="Notes (optional)" value={notes} onChangeText={setNotes} />
      </Card>
      <Card title="Payment">
        <SupplierPaymentFields value={payment} onChange={setPayment} amountLabel="Paid now" hint="Leave empty if you pay later. The rest is kept as money you owe." />
        <Button title="Paid in full" variant="secondary" disabled={!total} onPress={() => setPayment({ ...payment, amount: String(total) })} />
      </Card>
      <Message text={error} />
      <Button title="Save delivery" onPress={save} busy={busy} disabled={!lines.length} />
      {lines.length ? (
        <Button title="Clear" variant="danger" disabled={busy} onPress={() => confirm('Clear this delivery?', 'Every item in the list is removed.', 'Clear', reset)} />
      ) : null}
      {scanning ? <BarcodeScanner onClose={() => setScanning(false)} onScan={(code) => { setScanning(false); setSearch(code); }} /> : null}
      {editing ? (
        <LineSheet
          key={`${editing.line.productId}:${editing.at}`} line={editing.line} onClose={() => setEditing(null)}
          onSave={(line) => {
            set({ lines: editing.at < 0 ? [...lines, line] : lines.map((l, i) => (i === editing.at ? line : l)) });
            setEditing(null);
            setSearch('');
          }}
          onRemove={editing.at < 0 ? undefined : () => { set({ lines: lines.filter((_, i) => i !== editing.at) }); setEditing(null); }}
        />
      ) : null}
    </Screen>
  );
}

function LineSheet({ line, onSave, onRemove, onClose }: {
  line: ReceiveLine; onSave: (line: ReceiveLine) => void; onRemove?: () => void; onClose: () => void;
}) {
  const [form, setForm] = useState({
    quantity: line.quantity ? String(line.quantity) : '', cost: line.unitCost ? String(line.unitCost) : '',
    price: line.unitPrice ? String(line.unitPrice) : '', lot: line.lot, expiry: line.expiry,
  });
  const { error, run } = useAction();
  const bind = (key: keyof typeof form) => ({ value: form[key], onChangeText: (value: string) => setForm({ ...form, [key]: value }) });
  const save = () => run(async () => {
    const quantity = parseNumber(form.quantity, 'Quantity');
    const unitCost = parseNumber(form.cost, 'Cost');
    const unitPrice = parseNumber(form.price, 'Selling price');
    if (!(quantity > 0) || !(unitCost > 0) || !(unitPrice > 0)) throw new Error('Enter the quantity, cost and selling price.');
    onSave({ ...line, quantity, unitCost, unitPrice, lot: form.lot.trim(), expiry: form.expiry.trim() });
  });
  return (
    <Sheet title={line.name} onClose={onClose}>
      <Field label="Quantity" required keyboardType="decimal-pad" autoFocus {...bind('quantity')} />
      <Field label="Cost of one" required keyboardType="decimal-pad" {...bind('cost')} />
      <Field label="Selling price of one" required keyboardType="decimal-pad" {...bind('price')} />
      <Field label="Lot number (optional)" {...bind('lot')} />
      <Field label="Expiry date (optional)" placeholder="YYYY-MM-DD" keyboardType="numbers-and-punctuation" {...bind('expiry')} />
      <Message text={error} />
      <Button title="Save item" onPress={save} />
      {onRemove ? <Button title="Remove item" variant="danger" onPress={onRemove} /> : null}
    </Sheet>
  );
}
