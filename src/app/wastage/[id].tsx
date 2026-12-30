import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { formatQuantity, parseNumber } from '@/services/numbers';
import { searchStockItems } from '@/services/products';
import { deleteWastage, getWastage, saveWastage, WASTAGE_REASONS, type WastageReason } from '@/services/wastage';
import { errorMessage, useReady, useUser } from '@/stores/app';
import { Button, Card, Choice, Field, Message, Row, Screen, useAction } from '@/ui/components';
import { confirm } from '@/ui/confirm';
import { useLoad } from '@/ui/useLoad';

const REASONS = (Object.keys(WASTAGE_REASONS) as WastageReason[]).map((value) => ({ value, label: value }));

export default function WastageEntryScreen() {
  const { id: param } = useLocalSearchParams<{ id: string }>();
  const id = param === 'new' ? undefined : Number(param);
  const { db } = useReady();
  const actor = useUser();
  const [product, setProduct] = useState<{ id: number; name: string } | null>(null);
  const [search, setSearch] = useState('');
  const [quantity, setQuantity] = useState('');
  const [reason, setReason] = useState<WastageReason>('Spoiled');
  const [notes, setNotes] = useState('');
  const [loadError, setLoadError] = useState('');
  const { busy, error, run } = useAction();
  const find = useCallback(() => searchStockItems(db, search), [db, search]);
  const { data: found } = useLoad(find);

  useEffect(() => {
    if (!id) return;
    getWastage(db, id).then((row) => {
      if (!row) throw new Error('This wastage record no longer exists.');
      setProduct({ id: row.product_id, name: row.product_name });
      setQuantity(String(row.quantity));
      setReason(row.reason);
      setNotes(row.notes);
    }).catch((e) => setLoadError(errorMessage(e)));
  }, [db, id]);

  const save = () => run(async () => {
    if (!product) throw new Error('Choose a product.');
    await saveWastage(db, actor, { productId: product.id, quantity: parseNumber(quantity, 'Quantity'), reason, notes }, id);
    router.back();
  });
  const remove = () => confirm('Delete this record?', 'The quantity goes back into stock.', 'Delete', () => void run(async () => {
    if (!id) return;
    await deleteWastage(db, actor, id);
    router.back();
  }));

  return (
    <Screen>
      <Stack.Screen options={{ title: id ? 'Edit wastage' : 'Record wastage' }} />
      <Message text={loadError} />
      {product ? (
        <Row icon="cube-outline" title={product.name} subtitle="Tap to change" onPress={() => setProduct(null)} />
      ) : (
        <Card title="Product">
          <Field label="Search name or barcode" value={search} onChangeText={setSearch} autoCorrect={false} />
          {found?.map((p) => (
            <Row key={p.id} title={p.name} subtitle={`${formatQuantity(p.stock)} ${p.unit ?? ''} in stock`} onPress={() => setProduct(p)} />
          ))}
          {found && !found.length ? <Message kind="info" text="Nothing found." /> : null}
        </Card>
      )}
      <Card>
        <Field label="Quantity" required value={quantity} onChangeText={setQuantity} keyboardType="decimal-pad" />
        <Choice label="Reason" value={reason} options={REASONS} onChange={setReason} />
        <Field label="Notes (optional)" value={notes} onChangeText={setNotes} />
      </Card>
      <Message text={error} />
      <Button title="Save" onPress={save} busy={busy} />
      {id ? <Button title="Delete record" variant="danger" onPress={remove} disabled={busy} /> : null}
    </Screen>
  );
}
