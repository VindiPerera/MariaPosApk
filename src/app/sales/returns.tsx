import { router } from 'expo-router';
import { useCallback, useState } from 'react';
import { View } from 'react-native';
import { formatMoney } from '@/services/money';
import { listReturns } from '@/services/returns';
import { findSaleId } from '@/services/sales';
import { useReady, useUser } from '@/stores/app';
import { BarcodeScanner } from '@/ui/BarcodeScanner';
import { Button, Card, Field, Message, Row, useAction } from '@/ui/components';
import { ListPage } from '@/ui/ListPage';
import { useLoad } from '@/ui/useLoad';
import { usePeriod } from '@/ui/usePeriod';

const PAGE = 50;

export default function ReturnsScreen() {
  const { db, settings } = useReady();
  const user = useUser();
  const [invoice, setInvoice] = useState('');
  const [search, setSearch] = useState('');
  const [limit, setLimit] = useState(PAGE);
  const [scanning, setScanning] = useState(false);
  const { from, to, valid, picker } = usePeriod('days30', () => setLimit(PAGE));
  const { data, error } = useLoad(useCallback(
    async () => (valid ? listReturns(db, user, { from, to, search }, limit) : null), [db, user, from, to, search, limit, valid]));
  const finding = useAction();
  const start = (number: string) => finding.run(async () => {
    if (!number.trim()) throw new Error('Enter the bill number, or scan the barcode on the bill.');
    const id = await findSaleId(db, number);
    if (!id) throw new Error(`There is no bill ${number.trim()} on this phone.`);
    setInvoice('');
    router.push(`/sales/return/${id}`);
  });
  return (
    <View style={{ flex: 1 }}>
      <ListPage
        data={data} error={valid ? error : ''} keyOf={(r) => r.id} empty="No returns in these days." limit={limit} onMore={() => setLimit(limit + PAGE)}
        header={(
          <>
            <Card title="New return or exchange">
              <Button title="Scan the bill" onPress={() => setScanning(true)} />
              <Field label="Bill number" required value={invoice} onChangeText={setInvoice} autoCapitalize="characters" autoCorrect={false} onSubmitEditing={() => void start(invoice)} />
              <Message text={finding.error} />
              <Button title="Find the bill" variant="secondary" busy={finding.busy} onPress={() => void start(invoice)} />
            </Card>
            <Field label="Search old returns" value={search} onChangeText={setSearch} autoCorrect={false} autoCapitalize="none" />
            {picker}
          </>
        )}
        render={(r) => (
          <Row
            icon="return-down-back-outline" title={`${formatMoney(r.total, settings)}  •  ${r.return_number}`} onPress={() => router.push(`/billing/bill/${r.sale_id}?copy=1`)}
            subtitle={[r.invoice_number, r.date, r.cashier, r.notes].filter(Boolean).join('  •  ')}
          />
        )}
      />
      {scanning ? <BarcodeScanner onClose={() => setScanning(false)} onScan={(code) => { setScanning(false); void start(code); }} /> : null}
    </View>
  );
}
