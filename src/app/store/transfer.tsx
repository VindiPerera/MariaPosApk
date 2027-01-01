import { router } from 'expo-router';
import { useCallback, useState } from 'react';
import { Alert } from 'react-native';
import { formatQuantity, parseNumber } from '@/services/numbers';
import { listStore, transferToShop, type StoreItem } from '@/services/store';
import { useReady, useUser } from '@/stores/app';
import { syncSoon } from '@/stores/sync';
import { Body, Button, Card, Field, Message, Row, Screen, useAction } from '@/ui/components';
import { useLoad } from '@/ui/useLoad';

export default function TransferScreen() {
  const { db } = useReady();
  const actor = useUser();
  const [search, setSearch] = useState('');
  const [lines, setLines] = useState<{ item: StoreItem; quantity: string }[]>([]);
  const [notes, setNotes] = useState('');
  const { busy, error, run } = useAction();
  const { data, error: loadError } = useLoad(useCallback(async () => (search.trim() ? (await listStore(db, search, 15)).filter((i) => i.quantity > 0) : []), [db, search]));
  const found = data?.filter((i) => !lines.some((l) => l.item.id === i.id));
  const save = () => run(async () => {
    const number = await transferToShop(db, actor, lines.map((l) => ({ id: l.item.id, quantity: parseNumber(l.quantity, l.item.name) })), notes);
    syncSoon();
    router.back();
    Alert.alert('Moved to the shop', `Transfer ${number}`);
  });
  return (
    <Screen>
      <Card title="Add products">
        <Field label="Search name or barcode" hint="Any words of the name, in any order" value={search} onChangeText={setSearch} autoCorrect={false} />
        {found?.map((i) => (
          <Row key={i.id} title={i.name} subtitle={`${formatQuantity(i.quantity)} ${i.unit ?? ''} in the Store`} onPress={() => { setLines([...lines, { item: i, quantity: '' }]); setSearch(''); }} />
        ))}
        {search.trim() && found && !found.length ? <Message kind="info" text="Nothing found with stock in the Store." /> : null}
      </Card>
      <Message text={loadError} />
      {lines.map(({ item, quantity }) => (
        <Card key={item.id} title={item.name}>
          <Body>{formatQuantity(item.quantity)} {item.unit ?? ''} in the Store, {formatQuantity(item.shop)} in the shop</Body>
          <Field
            label="Quantity to move" required value={quantity} keyboardType="decimal-pad"
            onChangeText={(text) => setLines(lines.map((l) => (l.item.id === item.id ? { ...l, quantity: text } : l)))}
          />
          <Button title="Remove" variant="danger" onPress={() => setLines(lines.filter((l) => l.item.id !== item.id))} />
        </Card>
      ))}
      <Field label="Note (optional)" value={notes} onChangeText={setNotes} />
      <Message text={error} />
      <Button title="Move to the shop" onPress={save} busy={busy} disabled={!lines.length} />
    </Screen>
  );
}
