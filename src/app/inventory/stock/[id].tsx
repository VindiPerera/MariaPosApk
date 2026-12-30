import { useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { formatQuantity, parseNumber } from '@/services/numbers';
import { adjustStock, getStockHistory, REMOVAL_TYPES, type AdjustmentType } from '@/services/stock';
import { useReady, useUser } from '@/stores/app';
import { Body, Button, Card, Choice, Field, Message, Screen, useAction } from '@/ui/components';
import { useLoad } from '@/ui/useLoad';

const DIRECTIONS = [{ value: 'add', label: 'Add stock' }, { value: 'remove', label: 'Remove stock' }] as const;

export default function StockScreen() {
  const id = Number(useLocalSearchParams<{ id: string }>().id);
  const { db } = useReady();
  const actor = useUser();
  const [direction, setDirection] = useState<'add' | 'remove'>('add');
  const [removal, setRemoval] = useState<Exclude<AdjustmentType, 'manual_addition'>>('manual_removal');
  const [quantity, setQuantity] = useState('');
  const [reason, setReason] = useState('');
  const { busy, error, run } = useAction();
  const load = useCallback(async () => ({
    product: await db.get<{ name: string; stock: number; unit: string | null }>(
      'SELECT name, COALESCE(stock_quantity, 0) AS stock, unit FROM products WHERE id = ?', [id]),
    history: await getStockHistory(db, id),
  }), [db, id]);
  const { data, error: loadError, reload } = useLoad(load);

  const save = () => run(async () => {
    await adjustStock(db, actor, id, direction === 'add' ? 'manual_addition' : removal, parseNumber(quantity, 'Quantity'), reason);
    setQuantity('');
    setReason('');
    reload();
  });

  return (
    <Screen>
      <Message text={loadError} />
      {data?.product ? (
        <Card title={data.product.name}>
          <Body>In stock: {formatQuantity(data.product.stock)} {data.product.unit ?? ''}</Body>
        </Card>
      ) : null}
      <Card>
        <Choice label="Change" value={direction} options={DIRECTIONS} onChange={setDirection} />
        {direction === 'remove' ? <Choice label="Why" value={removal} options={REMOVAL_TYPES} onChange={setRemoval} /> : null}
        <Field label="Quantity" required value={quantity} onChangeText={setQuantity} keyboardType="decimal-pad" />
        <Field label="Reason" required value={reason} onChangeText={setReason} />
        <Message text={error} />
        <Button title="Save" onPress={save} busy={busy} />
      </Card>
      {data?.history.length ? (
        <Card title="History">
          {data.history.map((h) => (
            <Body key={h.id}>
              {h.quantity_change > 0 ? '+' : ''}{formatQuantity(h.quantity_change)}  •  {h.reason || h.change_type}{'\n'}
              {[h.created_at, h.username].filter(Boolean).join('  •  ')}
            </Body>
          ))}
        </Card>
      ) : null}
    </Screen>
  );
}
