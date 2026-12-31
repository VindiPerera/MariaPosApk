import { useCallback, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { checkPrices } from '@/services/cart';
import { formatMoney } from '@/services/money';
import { formatQuantity } from '@/services/numbers';
import { useReady } from '@/stores/app';
import { BarcodeScanner } from '@/ui/BarcodeScanner';
import { Body, Button, Card, Field, Message } from '@/ui/components';
import { ListPage } from '@/ui/ListPage';
import { space } from '@/ui/theme';
import { useLoad } from '@/ui/useLoad';

/** For "how much is this?", without putting it on the bill. */
export default function PriceCheckScreen() {
  const { db, settings } = useReady();
  const [search, setSearch] = useState('');
  const [scanning, setScanning] = useState(false);
  const { data, error } = useLoad(useCallback(async () => (search.trim() ? checkPrices(db, search) : null), [db, search]));
  return (
    <View style={styles.flex}>
      <ListPage
        data={data} error={error} keyOf={(p) => p.id} empty="Nothing found."
        header={(
          <>
            <Field label="Search name or barcode" value={search} onChangeText={setSearch} autoCorrect={false} autoFocus />
            <Button title="Scan barcode" variant="secondary" onPress={() => setScanning(true)} />
            {search.trim() ? null : <Message kind="info" text="Nothing is added to the bill here." />}
          </>
        )}
        render={(p) => (
          <Card title={`${p.name}  •  ${formatMoney(p.price, settings)}${p.unit ? ` per ${p.unit}` : ''}`}>
            <View style={styles.gap}>
              {p.wholesale_price > 0 && settings.restaurant_mode !== '1' ? <Body>Wholesale: {formatMoney(p.wholesale_price, settings)}</Body> : null}
              <Body>Stock: {p.is_unlimited ? 'Unlimited' : `${formatQuantity(p.stock)} ${p.unit ?? ''}`}</Body>
            </View>
          </Card>
        )}
      />
      {scanning ? <BarcodeScanner onClose={() => setScanning(false)} onScan={(code) => { setScanning(false); setSearch(code); }} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({ flex: { flex: 1 }, gap: { gap: space.xs } });
