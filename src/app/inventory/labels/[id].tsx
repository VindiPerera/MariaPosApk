import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { labelPage, labelsHtml } from '@/services/labels';
import { parseNumber } from '@/services/numbers';
import { getProduct } from '@/services/products';
import { useReady, useUser } from '@/stores/app';
import { Button, Card, Field, Message, Row, Screen, Toggle, useAction } from '@/ui/components';
import { printHtml, shareLabels } from '@/ui/print';
import { useLoad } from '@/ui/useLoad';

export default function LabelsScreen() {
  const id = Number(useLocalSearchParams<{ id: string }>().id);
  const { db, settings } = useReady();
  const user = useUser();
  const [counts, setCounts] = useState<Record<number, string>>({});
  const [showPrice, setShowPrice] = useState(true);
  const { busy, error, run } = useAction();
  const load = useCallback(async () => {
    const product = await getProduct(db, id);
    if (!product) throw new Error('This product no longer exists.');
    if (!product.variants) return { name: product.name, items: [{ id, label: product.barcode, name: product.name, barcode: product.barcode, price: product.price, made: product.manufactured_date, expires: product.expire_date }] };
    return { name: product.name, items: product.variants.filter((v) => v.id && v.is_active).map((v) => {
      const label = v.path.map(([, value]) => value).join(' / ');
      return { id: v.id!, label: `${label}  •  ${v.barcode}`, name: `${product.name} ${label}`, barcode: v.barcode, price: v.price };
    }) };
  }, [db, id]);
  const { data, error: loadError } = useLoad(load);
  if (!data) return <Screen><Message text={loadError} /></Screen>;

  const html = () => labelsHtml(data.items.map((item) => {
    const count = parseNumber(counts[item.id] ?? '', 'Number of labels');
    if (!Number.isInteger(count)) throw new Error('The number of labels must be a whole number.');
    return { ...item, count };
  }).filter((item) => item.count > 0), settings, showPrice);

  return (
    <Screen>
      <Stack.Screen options={{ title: `Labels: ${data.name}` }} />
      <Card title="How many labels?">
        {data.items.map((item) => (
          <Field key={item.id} label={item.label} value={counts[item.id] ?? ''} onChangeText={(text) => setCounts({ ...counts, [item.id]: text })} keyboardType="number-pad" />
        ))}
        <Toggle label="Show the price" value={showPrice} onChange={setShowPrice} />
      </Card>
      <Message text={error} />
      <Button title="Print" busy={busy} onPress={() => run(async () => { await printHtml(html()); })} />
      <Button title="Share as PDF" variant="secondary" disabled={busy} onPress={() => run(() => shareLabels(html(), labelPage(settings)))} />
      {user.role === 'admin' ? (
        <Row
          icon="resize-outline" title="Label size and paper" onPress={() => router.push('/settings/labels')}
          subtitle={`${settings.barcode_paper === 'roll' ? 'Label roll' : 'A4 sheet'}, ${settings.barcode_label_width} x ${settings.barcode_label_height} mm`}
        />
      ) : null}
    </Screen>
  );
}
