import { useCallback, useState } from 'react';
import { checkPrices, type Sellable } from '@/services/cart';
import { formatMoney } from '@/services/money';
import { formatQuantity } from '@/services/numbers';
import { useReady } from '@/stores/app';
import { BarcodeScanner } from './BarcodeScanner';
import { Button, Field, Message, Row } from './components';
import { Sheet } from './Sheet';
import { useLoad } from './useLoad';

/** Finds one product by name or barcode. Every variant is its own row. */
export function ProductPicker({ title, onPick, onClose }: { title: string; onPick: (product: Sellable) => void; onClose: () => void }) {
  const { db, settings } = useReady();
  const [search, setSearch] = useState('');
  const [scanning, setScanning] = useState(false);
  const { data, error } = useLoad(useCallback(() => checkPrices(db, search, 15), [db, search]));
  if (scanning) return <BarcodeScanner onClose={() => setScanning(false)} onScan={(code) => { setScanning(false); setSearch(code); }} />;
  return (
    <Sheet title={title} onClose={onClose}>
      <Field label="Search name or barcode" value={search} onChangeText={setSearch} autoCorrect={false} />
      <Button title="Scan barcode" variant="secondary" onPress={() => setScanning(true)} />
      {data?.map((p) => (
        <Row
          key={p.id} title={p.name} onPress={() => onPick(p)}
          subtitle={`${formatMoney(p.price, settings)}  •  ${p.is_unlimited ? 'Available' : `${formatQuantity(p.stock)} ${p.unit ?? ''} in stock`}`}
        />
      ))}
      {data && !data.length ? <Message kind="info" text="Nothing found." /> : null}
      <Message text={error} />
    </Sheet>
  );
}
