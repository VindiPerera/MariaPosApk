import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { listCategories } from '@/services/categories';
import { parseNumber } from '@/services/numbers';
import { UNITS } from '@/services/products';
import { getStoreProduct, saveStoreProduct } from '@/services/store';
import { useReady, useUser } from '@/stores/app';
import { BarcodeScanner } from '@/ui/BarcodeScanner';
import { Body, Button, Card, Choice, Field, Message, Screen, useAction } from '@/ui/components';
import { useLoad } from '@/ui/useLoad';

interface Form { name: string; barcode: string; category: string; unit: string; price: string; cost: string; wholesale: string; minStock: string; stock: string }
const show = (value: number) => (value ? String(value) : '');

export default function StoreProductScreen() {
  const { id: param } = useLocalSearchParams<{ id: string }>();
  const id = param === 'new' ? undefined : Number(param);
  const { db, settings } = useReady();
  const actor = useUser();
  const [typed, setTyped] = useState<Partial<Form>>({});
  const [scanning, setScanning] = useState(false);
  const { busy, error, run } = useAction();
  const { data, error: loadError } = useLoad(useCallback(async () => {
    const [categories, product] = await Promise.all([listCategories(db), id ? getStoreProduct(db, id) : null]);
    if (id && !product) throw new Error('This product no longer exists.');
    return { categories, product };
  }, [db, id]));
  if (!data) return <Screen><Message text={loadError} /></Screen>;
  const { product: p, categories } = data;
  if (p && !p.store_only) {
    return (
      <Screen>
        <Message kind="info" text={`${p.name} is already in the shop, so it is edited in Inventory.`} />
        <Button title="Open in Inventory" onPress={() => router.replace(`/inventory/${id}`)} />
      </Screen>
    );
  }
  const form: Form = {
    name: p?.name ?? '', barcode: p?.barcode ?? '', category: String(p?.category_id ?? ''), unit: p?.unit ?? '', price: show(p?.price ?? 0), cost: show(p?.cost ?? 0),
    wholesale: show(p?.wholesale_price ?? 0), minStock: p ? String(p.min_stock_level) : settings.default_min_stock, stock: '', ...typed,
  };
  const change = (changes: Partial<Form>) => setTyped({ ...typed, ...changes });
  const text = (key: keyof Form) => ({ value: form[key], onChangeText: (value: string) => change({ [key]: value }) });
  const save = () => run(async () => {
    await saveStoreProduct(db, actor, {
      name: form.name, barcode: form.barcode, category_id: Number(form.category) || null, unit: form.unit || null, price: parseNumber(form.price, 'Price'),
      cost: parseNumber(form.cost, 'Cost'), wholesale_price: parseNumber(form.wholesale, 'Wholesale price'), min_stock_level: parseNumber(form.minStock, 'Minimum stock'),
      stock: parseNumber(form.stock, 'Quantity'),
    }, id);
    router.back();
  });
  return (
    <Screen>
      <Stack.Screen options={{ title: id ? 'Edit product' : 'New product in the Store' }} />
      <Body>Billing and Inventory show this product after its first transfer to the shop.</Body>
      <Card>
        <Field label="Product name" required {...text('name')} />
        <Choice label="Category" value={form.category} onChange={(category) => change({ category })} options={[{ value: '', label: 'None' }, ...categories.map((c) => ({ value: String(c.id), label: c.name }))]} />
        <Choice label="Sold by" value={form.unit} onChange={(unit) => change({ unit })} options={[{ value: '', label: 'Item' }, ...UNITS.map((u) => ({ value: u, label: u }))]} />
        <Field label="Barcode" hint="Leave empty to make one" autoCapitalize="characters" autoCorrect={false} {...text('barcode')} />
        <Button title="Scan barcode" variant="secondary" onPress={() => setScanning(true)} />
      </Card>
      <Card>
        <Field label="Selling price" required keyboardType="decimal-pad" {...text('price')} />
        <Field label="Cost" keyboardType="decimal-pad" {...text('cost')} />
        <Field label="Wholesale price (optional)" keyboardType="decimal-pad" {...text('wholesale')} />
        <Field label="Minimum stock in the shop" keyboardType="decimal-pad" {...text('minStock')} />
        {id ? null : <Field label="Quantity in the Store now" keyboardType="decimal-pad" {...text('stock')} />}
      </Card>
      <Message text={error} />
      <Button title="Save" onPress={save} busy={busy} />
      {scanning ? <BarcodeScanner onClose={() => setScanning(false)} onScan={(barcode) => { setScanning(false); change({ barcode }); }} /> : null}
    </Screen>
  );
}
