import { useCallback, useState } from 'react';
import { deleteCategory, listCategories, saveCategory } from '@/services/categories';
import { useReady, useUser } from '@/stores/app';
import { Button, Card, Field, Message, Row, Screen, useAction } from '@/ui/components';
import { confirm } from '@/ui/confirm';
import { useLoad } from '@/ui/useLoad';

export default function CategoriesScreen() {
  const { db } = useReady();
  const actor = useUser();
  const [editing, setEditing] = useState<number | undefined>();
  const [name, setName] = useState('');
  const load = useCallback(() => listCategories(db), [db]);
  const { data, error: loadError, reload } = useLoad(load);
  const { busy, error, run } = useAction();

  const edit = (id?: number, value = '') => { setEditing(id); setName(value); };
  const finish = (work: () => Promise<void>) => run(async () => { await work(); edit(); reload(); });

  return (
    <Screen>
      <Card title={editing ? 'Edit category' : 'Add category'}>
        <Field label="Name" required value={name} onChangeText={setName} />
        <Message text={error} />
        <Button title="Save" busy={busy} onPress={() => finish(() => saveCategory(db, actor, name, editing))} />
        {editing ? (
          <>
            <Button title="Cancel" variant="secondary" onPress={() => edit()} disabled={busy} />
            <Button
              title="Delete category" variant="danger" disabled={busy}
              onPress={() => confirm('Delete this category?', name, 'Delete', () => void finish(() => deleteCategory(db, actor, editing)))}
            />
          </>
        ) : null}
      </Card>
      <Message text={loadError} />
      {data?.map((c) => <Row key={c.id} title={c.name} subtitle={`${c.products} product(s)`} onPress={() => edit(c.id, c.name)} />)}
    </Screen>
  );
}
