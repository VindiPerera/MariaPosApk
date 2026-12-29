import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { listProductSuppliers, listSuppliers, setProductSuppliers } from '@/services/suppliers';
import { useReady, useUser } from '@/stores/app';
import { Button, Card, Choice, Message, Screen, Toggle, useAction } from '@/ui/components';
import { useLoad } from '@/ui/useLoad';

export default function ProductSuppliersScreen() {
  const id = Number(useLocalSearchParams<{ id: string }>().id);
  const { db } = useReady();
  const user = useUser();
  /** The main supplier comes first. */
  const [changed, setChanged] = useState<number[] | null>(null);
  const { data, error: loadError } = useLoad(useCallback(async () => {
    const [all, linked] = await Promise.all([listSuppliers(db), listProductSuppliers(db, id)]);
    return { all, linked: linked.map((s) => s.id) };
  }, [db, id]));
  const { busy, error, run } = useAction();
  if (!data) return <Screen><Message text={loadError} /></Screen>;

  const chosen = changed ?? data.linked;
  const save = () => run(async () => { await setProductSuppliers(db, user, id, chosen); router.back(); });
  return (
    <Screen>
      {chosen.length > 1 ? (
        <Card>
          <Choice
            label="Main supplier" value={String(chosen[0])} onChange={(main) => setChanged([Number(main), ...chosen.filter((s) => s !== Number(main))])}
            options={data.all.filter((s) => chosen.includes(s.id)).map((s) => ({ value: String(s.id), label: s.name }))}
          />
        </Card>
      ) : null}
      <Card title="Suppliers of this product">
        {data.all.map((s) => (
          <Toggle key={s.id} label={s.name} value={chosen.includes(s.id)} onChange={(on) => setChanged(on ? [...chosen, s.id] : chosen.filter((c) => c !== s.id))} />
        ))}
        {data.all.length ? null : <Message kind="info" text="No suppliers yet." />}
        <Button title="Add supplier" variant="secondary" onPress={() => router.push('/suppliers/edit/new')} />
      </Card>
      <Message text={error} />
      <Button title="Save" onPress={save} busy={busy} />
    </Screen>
  );
}
