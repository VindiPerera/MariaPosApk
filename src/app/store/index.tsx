import { router } from 'expo-router';
import { useCallback, useState } from 'react';
import { formatMoney } from '@/services/money';
import { formatQuantity, parseNumber } from '@/services/numbers';
import { addToStore, countStore, getStoreTotals, listNotInStore, listStore, receiveIntoStore, removeFromStore, type StoreItem } from '@/services/store';
import { useReady, useUser } from '@/stores/app';
import { AmountRow } from '@/ui/AmountRow';
import { Body, Button, Card, Field, Message, Row, useAction } from '@/ui/components';
import { confirm } from '@/ui/confirm';
import { ListPage } from '@/ui/ListPage';
import { Sheet } from '@/ui/Sheet';
import { useLoad } from '@/ui/useLoad';

const PAGE = 100;
const amount = (i: StoreItem, value: number) => `${formatQuantity(value)}${i.unit ? ` ${i.unit}` : ''}`;

export default function StoreScreen() {
  const { db, settings } = useReady();
  const [search, setSearch] = useState('');
  const [limit, setLimit] = useState(PAGE);
  const [chosen, setChosen] = useState<StoreItem | null>(null);
  const [adding, setAdding] = useState(false);
  const { data, error, reload } = useLoad(useCallback(
    async () => ({ items: await listStore(db, search, limit), totals: await getStoreTotals(db) }), [db, search, limit]), { live: true });
  return (
    <>
      <ListPage
        data={data?.items ?? null} error={error} limit={limit} onMore={() => setLimit(limit + PAGE)} keyOf={(i) => i.id}
        empty={search ? 'Nothing found.' : 'The Store is empty. Add a shop product, or make a new one.'}
        header={(
          <>
            {data ? <Card><AmountRow label={`${data.totals.products} product(s), at cost`} amount={data.totals.value} strong /></Card> : null}
            <Button title="Transfer to shop" icon="arrow-forward-outline" onPress={() => router.push('/store/transfer')} />
            <Button title="Add a shop product" variant="secondary" onPress={() => setAdding(true)} />
            <Button title="New product, only in the Store" variant="secondary" onPress={() => router.push('/store/product/new')} />
            <Row icon="time-outline" title="Transfers and report" onPress={() => router.push('/store/history')} />
            <Field label="Search name or barcode" value={search} onChangeText={setSearch} autoCorrect={false} />
          </>
        )}
        render={(i) => (
          <Row
            icon="cube-outline" title={`${i.name}  •  ${amount(i, i.quantity)}`} onPress={() => setChosen(i)}
            subtitle={[i.store_only ? 'Not in the shop yet' : `${amount(i, i.shop)} in the shop`, i.quantity > 0 && `Cost ${formatMoney(i.cost, settings)}`, i.category, i.barcode].filter(Boolean).join('  •  ')}
          />
        )}
      />
      {chosen ? <ItemSheet item={chosen} onDone={() => { setChosen(null); reload(); }} onClose={() => setChosen(null)} /> : null}
      {adding ? <AddSheet onDone={() => { setAdding(false); reload(); }} onClose={() => setAdding(false)} /> : null}
    </>
  );
}

function ItemSheet({ item, onDone, onClose }: { item: StoreItem; onDone: () => void; onClose: () => void }) {
  const { db } = useReady();
  const actor = useUser();
  const [what, setWhat] = useState<'receive' | 'count' | null>(null);
  const [quantity, setQuantity] = useState('');
  const [cost, setCost] = useState(item.cost ? String(item.cost) : '');
  const [note, setNote] = useState('');
  const { busy, error, run } = useAction();
  const save = () => run(async () => {
    if (!quantity.trim()) throw new Error('Enter the quantity.');
    const value = parseNumber(quantity, 'Quantity');
    if (what === 'receive') await receiveIntoStore(db, actor, item.id, { quantity: value, cost: parseNumber(cost, 'Cost'), reference: note });
    else await countStore(db, actor, item.id, value, note);
    onDone();
  });
  const remove = () => confirm(
    item.store_only ? `Delete ${item.name}?` : `Take ${item.name} off the Store list?`,
    item.store_only ? `It was never in the shop, so it is deleted${item.quantity > 0 ? `, with the ${amount(item, item.quantity)} in the Store` : ''}.` : 'The product in the shop stays as it is.',
    item.store_only ? 'Delete' : 'Take off', () => void run(async () => { await removeFromStore(db, actor, item.id); onDone(); }));
  return (
    <Sheet title={item.name} onClose={onClose}>
      <Body>In the Store: {amount(item, item.quantity)}</Body>
      {what ? (
        <>
          <Field label={what === 'receive' ? 'Quantity received' : 'Quantity counted'} required value={quantity} onChangeText={setQuantity} keyboardType="decimal-pad" />
          {what === 'receive' ? <Field label="Cost of one" value={cost} onChangeText={setCost} keyboardType="decimal-pad" /> : null}
          <Field label={what === 'receive' ? 'Reference (optional)' : 'Reason (optional)'} value={note} onChangeText={setNote} />
          <Message text={error} />
          <Button title="Save" onPress={save} busy={busy} />
        </>
      ) : (
        <>
          <Button title="Receive stock" onPress={() => setWhat('receive')} />
          <Button title="Correct the quantity" variant="secondary" onPress={() => setWhat('count')} />
          <Button title="Edit product" variant="secondary" onPress={() => { onClose(); router.push(item.store_only ? `/store/product/${item.id}` : `/inventory/${item.id}`); }} />
          <Message text={error} />
          <Button title={item.store_only ? 'Delete' : 'Take off the Store list'} variant="danger" onPress={remove} disabled={busy} />
        </>
      )}
    </Sheet>
  );
}

function AddSheet({ onDone, onClose }: { onDone: () => void; onClose: () => void }) {
  const { db } = useReady();
  const actor = useUser();
  const [search, setSearch] = useState('');
  const { data } = useLoad(useCallback(() => listNotInStore(db, search), [db, search]));
  const { error, run } = useAction();
  return (
    <Sheet title="Add a shop product" onClose={onClose}>
      <Field label="Search name or barcode" value={search} onChangeText={setSearch} autoCorrect={false} />
      <Message text={error} />
      {data?.map((p) => (
        <Row key={p.id} title={p.name} subtitle={`${formatQuantity(p.shop)} in the shop`} onPress={() => void run(async () => { await addToStore(db, actor, p.id); onDone(); })} />
      ))}
      {data && !data.length ? <Message kind="info" text="Nothing found." /> : null}
    </Sheet>
  );
}
