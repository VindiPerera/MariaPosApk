import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { listCategories, type Category } from '@/services/categories';
import { parseNumber } from '@/services/numbers';
import { deleteImage } from '@/services/productImages';
import { deleteProduct, getProduct, saveProduct, UNITS, type DiscountType, type ProductInput } from '@/services/products';
import { listTaxClasses, type TaxClass } from '@/services/taxClasses';
import { errorMessage, useReady, useUser } from '@/stores/app';
import { BarcodeScanner } from '@/ui/BarcodeScanner';
import { Button, Card, Choice, Field, Message, Row, Screen, Toggle, useAction } from '@/ui/components';
import { confirm } from '@/ui/confirm';
import { ProductPhoto } from '@/ui/ProductPhoto';
import { VariantsEditor, type VariantForm } from '@/ui/VariantsEditor';

const DISCOUNTS = [
  { value: 'none', label: 'None' }, { value: 'fixed', label: 'Fixed amount' }, { value: 'percentage', label: 'Percent (%)' },
] as const;

/** The product as typed. Numbers stay text until it is saved. */
interface Form {
  name: string; barcode: string; category: string; tax: string; hsn: string; description: string;
  price: string; cost: string; wholesale: string; stock: string; minStock: string;
  discountType: DiscountType; discount: string; unlimited: boolean; unit: string; expiry: string; made: string;
  image: string | null; variants: VariantForm[] | null;
  hasSecond: boolean; price2: string; cost2: string; stock2: number; add2: string; inStore: boolean; kot: boolean;
}

const show = (value: number) => (value ? String(value) : '');

const toForm = (p: ProductInput): Form => ({
  name: p.name, barcode: p.barcode, category: String(p.category_id ?? ''), tax: String(p.tax_class_id ?? ''),
  hsn: p.hsn_sac_code, description: p.description, price: show(p.price), cost: show(p.cost),
  wholesale: show(p.wholesale_price), stock: show(p.stock), minStock: String(p.min_stock_level),
  discountType: p.discount_type, discount: show(p.discount_value), unlimited: p.is_unlimited, unit: p.unit ?? '',
  expiry: p.expire_date, made: p.manufactured_date ?? '', image: p.image_path,
  hasSecond: !!p.second, price2: show(p.second?.price ?? 0), cost2: show(p.second?.cost ?? 0), stock2: p.second?.stock ?? 0, add2: '', inStore: false, kot: p.kot !== false,
  variants: p.variants && p.variants.map((v) => ({
    id: v.id, path: v.path, barcode: v.barcode, price: show(v.price), cost: show(v.cost),
    wholesale_price: show(v.wholesale_price), min_stock_level: String(v.min_stock_level), stock: show(v.stock), is_active: v.is_active,
  })),
});

const toInput = (f: Form): ProductInput => ({
  name: f.name, barcode: f.barcode, category_id: Number(f.category) || null, tax_class_id: Number(f.tax) || null,
  hsn_sac_code: f.hsn, description: f.description, price: parseNumber(f.price, 'Price'), cost: parseNumber(f.cost, 'Cost'),
  wholesale_price: parseNumber(f.wholesale, 'Wholesale price'), stock: parseNumber(f.stock, 'Opening stock'),
  min_stock_level: parseNumber(f.minStock, 'Minimum stock'), discount_type: f.discountType,
  discount_value: parseNumber(f.discount, 'Discount'), is_unlimited: f.unlimited, unit: f.unit || null,
  expire_date: f.expiry.trim(), manufactured_date: f.made.trim(), image_path: f.image, inStore: f.inStore, kot: f.kot,
  ...(f.variants || f.unlimited || f.unit ? {} : {
    second: f.hasSecond
      ? { price: parseNumber(f.price2, '2nd selling price'), cost: parseNumber(f.cost2, '2nd cost'), stock: f.stock2, add: parseNumber(f.add2, '2nd quantity') } : null,
  }),
  variants: f.variants && f.variants.map((v) => ({
    id: v.id, path: v.path, barcode: v.barcode, is_active: v.is_active, price: parseNumber(v.price, 'Price'),
    cost: parseNumber(v.cost, 'Cost'), wholesale_price: parseNumber(v.wholesale_price, 'Wholesale price'),
    min_stock_level: parseNumber(v.min_stock_level, 'Minimum stock'), stock: parseNumber(v.stock, 'Opening stock'),
  })),
});

export default function ProductScreen() {
  const { id: param } = useLocalSearchParams<{ id: string }>();
  const id = param === 'new' ? undefined : Number(param);
  const { db, settings } = useReady();
  const actor = useUser();
  const [form, setForm] = useState<Form | null>(null);
  const [savedImage, setSavedImage] = useState<string | null>(null);
  const [hadVariants, setHadVariants] = useState(false);
  const [categories, setCategories] = useState<Category[]>([]);
  const [taxes, setTaxes] = useState<TaxClass[]>([]);
  const [loadError, setLoadError] = useState('');
  const [scanning, setScanning] = useState(false);
  const { busy, error, run } = useAction();

  useEffect(() => {
    const load = async () => {
      const [c, t, product] = await Promise.all([listCategories(db), listTaxClasses(db), id ? getProduct(db, id) : null]);
      if (id && !product) throw new Error('This product no longer exists.');
      setCategories(c);
      setTaxes(t);
      setSavedImage(product?.image_path ?? null);
      setHadVariants(!!product?.variants);
      setForm(product ? toForm(product) : {
        name: '', barcode: '', category: '', tax: '', hsn: '', description: '', price: '', cost: '', wholesale: '',
        stock: '', minStock: settings.default_min_stock, discountType: 'none', discount: '', unlimited: false, unit: '',
        expiry: '', made: '', image: null, variants: null, hasSecond: false, price2: '', cost2: '', stock2: 0, add2: '', inStore: false, kot: true,
      });
    };
    load().catch((e) => setLoadError(errorMessage(e)));
  }, [db, id, settings.default_min_stock]);

  if (!form) return <Screen><Message text={loadError} /></Screen>;

  const change = (changes: Partial<Form>) => setForm({ ...form, ...changes });
  const text = (key: 'name' | 'barcode' | 'hsn' | 'description' | 'price' | 'cost' | 'wholesale' | 'stock' | 'minStock' | 'discount' | 'expiry' | 'made' | 'price2' | 'cost2' | 'add2') =>
    ({ value: form[key], onChangeText: (value: string) => change({ [key]: value }) });

  const save = () => run(async () => {
    await saveProduct(db, actor, toInput(form), id);
    if (savedImage !== form.image) deleteImage(savedImage);
    router.back();
  });
  const remove = () => confirm('Delete this product?', 'Past sales are kept.', 'Delete', () => void run(async () => {
    if (!id) return;
    await deleteProduct(db, actor, id);
    deleteImage(savedImage);
    router.back();
  }));

  return (
    <Screen>
      <Stack.Screen options={{ title: id ? 'Edit product' : 'Add product' }} />
      <Card>
        <Field label="Product name" required {...text('name')} />
        <Choice
          label="Category" value={form.category} onChange={(category) => change({ category })}
          options={[{ value: '', label: 'None' }, ...categories.map((c) => ({ value: String(c.id), label: c.name }))]}
        />
        <Choice
          label="Sold by" value={form.unit} onChange={(unit) => change({ unit })}
          options={[{ value: '', label: 'Item' }, ...UNITS.map((u) => ({ value: u, label: u }))]}
        />
        {settings.variants_enabled === '1' || hadVariants ? (
          <Toggle label="This product has variants" value={!!form.variants} onChange={(on) => change({ variants: on ? [] : null })} />
        ) : null}
        {settings.restaurant_mode === '1' ? <Toggle label="KOT product (goes on kitchen tickets)" value={form.kot} onChange={(kot) => change({ kot })} /> : null}
      </Card>
      <Card title={form.variants ? 'Values for new variants' : 'Price'}>
        <Field label="Selling price" required keyboardType="decimal-pad" {...text('price')} />
        <Field label="Cost" keyboardType="decimal-pad" {...text('cost')} />
        <Field label="Wholesale price (optional)" keyboardType="decimal-pad" {...text('wholesale')} />
        <Field label="Minimum stock" keyboardType="decimal-pad" {...text('minStock')} />
      </Card>
      {form.variants ? (
        <VariantsEditor
          variants={form.variants} onChange={(variants) => change({ variants })}
          defaults={{ price: form.price, cost: form.cost, wholesale_price: form.wholesale, min_stock_level: form.minStock }}
        />
      ) : (
        <Card title="Stock">
          <Toggle label="Unlimited stock (not counted)" value={form.unlimited} onChange={(unlimited) => change({ unlimited })} />
          {form.unlimited || id ? null : <Field label="Opening stock" keyboardType="decimal-pad" {...text('stock')} />}
          <Field label="Barcode" hint="Leave empty to make one" autoCapitalize="characters" autoCorrect={false} {...text('barcode')} />
          <Button title="Scan barcode" variant="secondary" onPress={() => setScanning(true)} />
          <Field label="Manufactured date (optional)" hint="Printed on barcode labels, with the expiry date" placeholder="YYYY-MM-DD" keyboardType="numbers-and-punctuation" {...text('made')} />
          <Field label="Expiry date (optional)" placeholder="YYYY-MM-DD" keyboardType="numbers-and-punctuation" {...text('expiry')} />
        </Card>
      )}
      {form.variants || form.unlimited || form.unit ? null : (
        <Card title="2nd price">
          <Toggle label="Add a 2nd price" value={form.hasSecond} onChange={(hasSecond) => change({ hasSecond })} />
          {form.hasSecond ? (
            <>
              <Field label="2nd selling price" required keyboardType="decimal-pad" {...text('price2')} />
              <Field label="2nd cost" required keyboardType="decimal-pad" {...text('cost2')} />
              <Field label={form.stock2 ? 'Add more at the 2nd price' : '2nd quantity'} hint={form.stock2 ? `${form.stock2} in stock at the 2nd price` : undefined} keyboardType="number-pad" {...text('add2')} />
              <Message kind="info" text="When it is sold, the cashier chooses which price." />
            </>
          ) : form.stock2 ? <Message kind="info" text={`${form.stock2} in stock at the 2nd price will take the selling price above.`} /> : null}
        </Card>
      )}
      {id && !form.unlimited ? (form.variants ?? [{ id, path: [] }]).filter((v) => v.id).map((v) => (
        <Row
          key={v.id} icon="swap-vertical-outline" onPress={() => router.push(`/inventory/stock/${v.id}`)}
          title={v.path.length ? `Adjust stock: ${v.path.map(([, value]) => value).join(' / ')}` : 'Adjust stock'}
          subtitle="Unsaved changes on this page are kept"
        />
      )) : null}
      {id ? (
        <Row icon="barcode-outline" title="Print barcode labels" subtitle="Uses the saved name and price" onPress={() => router.push(`/inventory/labels/${id}`)} />
      ) : null}
      {id && !form.variants ? (
        <Row icon="business-outline" title="Suppliers of this product" subtitle="Unsaved changes on this page are kept" onPress={() => router.push(`/inventory/suppliers/${id}`)} />
      ) : null}
      {id || form.unlimited ? null : <Card><Toggle label="Also keep this product in the Store" value={form.inStore} onChange={(inStore) => change({ inStore })} /></Card>}
      <Card title="Discount and tax">
        <Choice label="Discount" value={form.discountType} options={DISCOUNTS} onChange={(discountType) => change({ discountType })} />
        {form.discountType === 'none' ? null : <Field label="Discount value" keyboardType="decimal-pad" {...text('discount')} />}
        <Choice
          label="Tax" value={form.tax} onChange={(tax) => change({ tax })}
          options={[{ value: '', label: 'Default' }, ...taxes.map((t) => ({ value: String(t.id), label: `${t.name} (${t.rate}%)` }))]}
        />
        <Field label="HSN / SAC code (optional)" {...text('hsn')} />
      </Card>
      <ProductPhoto name={form.image} onChange={(image) => change({ image })} />
      <Card><Field label="Description (optional)" multiline {...text('description')} /></Card>
      <Message text={error} />
      <Button title="Save" onPress={save} busy={busy} />
      {id ? <Button title="Delete product" variant="danger" onPress={remove} disabled={busy} /> : null}
      {scanning ? (
        <BarcodeScanner onClose={() => setScanning(false)} onScan={(barcode) => { setScanning(false); change({ barcode }); }} />
      ) : null}
    </Screen>
  );
}
