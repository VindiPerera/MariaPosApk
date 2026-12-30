import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { formatQuantity } from '@/services/numbers';
import type { MenuItem } from '@/services/waiterClient';
import { connect, useWaiter, useWaiterLink, type DraftLine } from '@/stores/waiter';
import { Body, Button, Card, Choice, Field, Message, Row, useAction } from '@/ui/components';
import { ListPage } from '@/ui/ListPage';
import { QuantitySheet } from '@/ui/QuantitySheet';
import { Sheet } from '@/ui/Sheet';
import { useLoad } from '@/ui/useLoad';

const NONE: DraftLine[] = [];

export default function WaiterOrder() {
  const { id, number } = useLocalSearchParams<{ id: string; number: string }>();
  const link = useWaiterLink();
  const client = useMemo(() => connect(link), [link]);
  const menu = useWaiter((s) => s.menu);
  const lines = useWaiter((s) => s.drafts[id]?.lines) ?? NONE;
  const setDraft = useWaiter((s) => s.setDraft);
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('');
  const [weighing, setWeighing] = useState<MenuItem | null>(null);
  const [editing, setEditing] = useState<number | null>(null);
  const { busy, error, run } = useAction();
  // The menu is read again each time, for new prices and stock
  const load = useCallback(async () => {
    const [table, fresh] = await Promise.all([client.getTable(id), client.getMenu()]);
    useWaiter.setState({ menu: fresh });
    return table;
  }, [client, id]);
  const { data: table, error: loadError, reload } = useLoad(load);

  const add = (item: MenuItem, quantity: number) => {
    const at = lines.findIndex((l) => l.item.id === item.id && !l.note);
    setDraft(id, at < 0 ? [...lines, { item, quantity, note: '' }] : lines.map((l, i) => (i === at ? { ...l, quantity: l.quantity + quantity } : l)));
  };
  const change = (at: number, changes: Partial<DraftLine>) =>
    setDraft(id, lines.flatMap((l, i) => (i !== at ? [l] : (changes.quantity ?? l.quantity) > 0 ? [{ ...l, ...changes }] : [])));
  const send = () => run(async () => {
    const { requestId } = useWaiter.getState().drafts[id];
    try {
      await client.order(id, requestId, lines.map((l) => ({ productId: l.item.id, quantity: l.quantity, note: l.note.trim() })));
    } catch (e) {
      reload();
      throw e;
    }
    setDraft(id, []);
    router.back();
  });

  const words = search.trim().toLowerCase();
  const items = menu?.items.filter((i) => (!category || i.category === category) && i.name.toLowerCase().includes(words)) ?? null;
  const line = editing === null ? undefined : lines[editing];
  return (
    <>
      <Stack.Screen options={{ title: `Table ${number}` }} />
      <ListPage
        data={items} error={loadError} empty="Nothing found." keyOf={(i) => i.id}
        render={(item) => (
          <Row
            title={item.name} subtitle={`${item.price}${item.unit ? ` per ${item.unit}` : ''}${item.inStock ? '' : '  •  Out of stock'}`} icon="add-circle-outline"
            onPress={() => { if (!item.inStock || busy) return; if (item.unit) setWeighing(item); else add(item, 1); }}
          />
        )}
        header={(
          <>
            {lines.length ? (
              <Card title="New order">
                {lines.map((l, i) => (
                  <Row key={i} title={`${formatQuantity(l.quantity)}${l.item.unit ? ` ${l.item.unit}` : ''} x ${l.item.name}`} subtitle={l.note || 'Tap to change or add a note'} onPress={() => { if (!busy) setEditing(i); }} />
                ))}
                <Message text={error} />
                <Button title="Send to the main POS" busy={busy} onPress={send} />
              </Card>
            ) : null}
            {table?.items.length ? (
              <Card title="Already ordered">
                {table.items.map((i, n) => <Body key={n}>{formatQuantity(i.quantity)}{i.unitLabel ? ` ${i.unitLabel}` : ''} x {i.name}</Body>)}
              </Card>
            ) : null}
            <Field label="Search" value={search} onChangeText={setSearch} />
            {menu?.categories.length ? (
              <Choice label="Category" value={category} onChange={setCategory} options={[{ value: '', label: 'All' }, ...menu.categories.map((c) => ({ value: c.id, label: c.label }))]} />
            ) : null}
          </>
        )}
      />
      {weighing ? (
        <QuantitySheet title={weighing.name} unit={weighing.unit} onClose={() => setWeighing(null)} onSave={async (quantity) => {
          if (!(quantity > 0)) throw new Error('Enter a quantity.');
          add(weighing, quantity);
        }} />
      ) : null}
      {line ? (
        <Sheet title={line.item.name} closeTitle="Done" onClose={() => setEditing(null)}>
          <Field label="Note for the kitchen" value={line.note} maxLength={120} onChangeText={(note) => change(editing!, { note })} />
          {line.item.unit ? null : (
            <>
              <Button title={`One more (now ${formatQuantity(line.quantity)})`} variant="secondary" onPress={() => change(editing!, { quantity: line.quantity + 1 })} />
              {line.quantity > 1 ? <Button title="One less" variant="secondary" onPress={() => change(editing!, { quantity: line.quantity - 1 })} /> : null}
            </>
          )}
          <Button title="Remove" variant="danger" onPress={() => { change(editing!, { quantity: 0 }); setEditing(null); }} />
        </Sheet>
      ) : null}
    </>
  );
}
