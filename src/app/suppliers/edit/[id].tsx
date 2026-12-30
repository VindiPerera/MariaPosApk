import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { deleteSupplier, getSupplier, saveSupplier, type SupplierInput } from '@/services/suppliers';
import { useReady, useUser } from '@/stores/app';
import { Button, Card, Field, Message, Screen, useAction } from '@/ui/components';
import { confirm } from '@/ui/confirm';
import { useLoad } from '@/ui/useLoad';

const EMPTY: SupplierInput = { name: '', contact_person: '', phone: '', email: '', address: '', notes: '' };

export default function SupplierFormScreen() {
  const { id: param } = useLocalSearchParams<{ id: string }>();
  const id = param === 'new' ? undefined : Number(param);
  const { db } = useReady();
  const user = useUser();
  const [typed, setTyped] = useState<Partial<SupplierInput>>({});
  const { data, error: loadError } = useLoad(useCallback(async () => (id ? getSupplier(db, id) : null), [db, id]));
  const { busy, error, run } = useAction();
  if (id && !data) return <Screen><Message text={loadError} /></Screen>;

  const { name, contact_person, phone, email, address, notes } = { ...(data ?? EMPTY), ...typed };
  const form: SupplierInput = { name, contact_person, phone, email, address, notes };
  const bind = (key: keyof SupplierInput) => ({ value: form[key], onChangeText: (value: string) => setTyped({ ...typed, [key]: value }) });
  const save = () => run(async () => { await saveSupplier(db, user, form, id); router.back(); });
  const remove = () => confirm('Delete this supplier?', 'Past deliveries are kept.', 'Delete', () => void run(async () => {
    if (id) await deleteSupplier(db, user, id);
    router.dismissTo('/suppliers');
  }));
  return (
    <Screen>
      <Stack.Screen options={{ title: id ? 'Edit supplier' : 'Add supplier' }} />
      <Card>
        <Field label="Supplier name" required {...bind('name')} />
        <Field label="Contact person (optional)" {...bind('contact_person')} />
        <Field label="Phone (optional)" keyboardType="phone-pad" {...bind('phone')} />
        <Field label="Email (optional)" keyboardType="email-address" autoCapitalize="none" {...bind('email')} />
        <Field label="Address (optional)" multiline {...bind('address')} />
        <Field label="Notes (optional)" multiline {...bind('notes')} />
      </Card>
      <Message text={error} />
      <Button title="Save" onPress={save} busy={busy} />
      {id ? <Button title="Delete supplier" variant="danger" onPress={remove} disabled={busy} /> : null}
    </Screen>
  );
}
