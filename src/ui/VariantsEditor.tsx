import { useState } from 'react';
import { combinations, pathLabel, type OptionPath } from '@/services/variants';
import { BarcodeScanner } from './BarcodeScanner';
import { Body, Button, Card, Field, Message, Toggle, useAction } from './components';

/** A variant as typed. Numbers stay text until the product is saved. */
export interface VariantForm {
  id?: number;
  path: OptionPath;
  barcode: string;
  price: string;
  cost: string;
  wholesale_price: string;
  min_stock_level: string;
  stock: string;
  is_active: boolean;
}

const OPTION = { name: '', values: '' };

export function VariantsEditor({ variants, onChange, defaults }: {
  variants: VariantForm[];
  onChange: (variants: VariantForm[]) => void;
  defaults: Pick<VariantForm, 'price' | 'cost' | 'wholesale_price' | 'min_stock_level'>;
}) {
  const [options, setOptions] = useState([OPTION]);
  const [scanFor, setScanFor] = useState<number | null>(null);
  const { error, run } = useAction();

  const setOption = (index: number, change: Partial<typeof OPTION>) =>
    setOptions(options.map((o, i) => (i === index ? { ...o, ...change } : o)));
  const setVariant = (index: number, change: Partial<VariantForm>) =>
    onChange(variants.map((v, i) => (i === index ? { ...v, ...change } : v)));

  const add = () => run(async () => {
    const known = new Set(variants.map((v) => pathLabel(v.path)));
    const added = combinations(options).filter((path) => !known.has(pathLabel(path)));
    onChange([...variants, ...added.map((path) => ({ ...defaults, path, barcode: '', stock: '', is_active: true }))]);
    setOptions([OPTION]);
  });

  return (
    <>
      <Card title="Add variants">
        <Body>Example: name “Size”, values “S, M, L”. Add a second option to get every combination.</Body>
        {options.map((option, i) => (
          <Card key={i}>
            <Field label={`Option ${i + 1} name`} required value={option.name} onChangeText={(name) => setOption(i, { name })} />
            <Field label="Values, separated by commas" required value={option.values} onChangeText={(values) => setOption(i, { values })} />
          </Card>
        ))}
        {options.length < 5 ? <Button title="Add another option" variant="secondary" onPress={() => setOptions([...options, OPTION])} /> : null}
        <Message text={error} />
        <Button title="Make variants" onPress={add} />
      </Card>
      {variants.map((variant, i) => (
        <Card key={variant.id ?? pathLabel(variant.path)} title={pathLabel(variant.path)}>
          <Field label="Price" required value={variant.price} onChangeText={(price) => setVariant(i, { price })} keyboardType="decimal-pad" />
          <Field label="Cost" value={variant.cost} onChangeText={(cost) => setVariant(i, { cost })} keyboardType="decimal-pad" />
          <Field label="Wholesale price (optional)" value={variant.wholesale_price} onChangeText={(wholesale_price) => setVariant(i, { wholesale_price })} keyboardType="decimal-pad" />
          <Field label="Barcode" hint="Leave empty to make one" value={variant.barcode} onChangeText={(barcode) => setVariant(i, { barcode })} autoCapitalize="characters" autoCorrect={false} />
          <Button title="Scan barcode" variant="secondary" onPress={() => setScanFor(i)} />
          <Field label="Minimum stock" value={variant.min_stock_level} onChangeText={(min_stock_level) => setVariant(i, { min_stock_level })} keyboardType="decimal-pad" />
          {variant.id ? (
            <Toggle label="Sell this variant" value={variant.is_active} onChange={(is_active) => setVariant(i, { is_active })} />
          ) : (
            <Field label="Opening stock" value={variant.stock} onChangeText={(stock) => setVariant(i, { stock })} keyboardType="decimal-pad" />
          )}
          <Button title="Remove variant" variant="danger" onPress={() => onChange(variants.filter((_, n) => n !== i))} />
        </Card>
      ))}
      {scanFor === null ? null : (
        <BarcodeScanner
          onClose={() => setScanFor(null)}
          onScan={(barcode) => { setVariant(scanFor, { barcode }); setScanFor(null); }}
        />
      )}
    </>
  );
}
