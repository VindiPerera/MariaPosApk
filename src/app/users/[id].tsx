import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import {
  defaultPermissions, PERMISSION_KEYS, PERMISSION_LABELS, ROLE_LABELS, ROLES, type Role,
} from '@/services/permissions';
import { getPermissions, getUser, saveUser, setUserActive, type UserInput } from '@/services/users';
import { errorMessage, useReady, useUser } from '@/stores/app';
import { Body, Button, Card, Choice, Field, Message, Screen, Toggle, useAction } from '@/ui/components';

const EMPTY: UserInput = {
  username: '', full_name: '', email: '', role: 'cashier', password: '', permissions: defaultPermissions('cashier'),
};

export default function UserScreen() {
  const { id: param } = useLocalSearchParams<{ id: string }>();
  const id = param === 'new' ? undefined : Number(param);
  const { db } = useReady();
  const actor = useUser();
  const [form, setForm] = useState<UserInput | null>(id ? null : EMPTY);
  const [active, setActive] = useState(true);
  const [loadError, setLoadError] = useState('');
  const { busy, error, run } = useAction();

  useEffect(() => {
    if (!id) return;
    const load = async () => {
      const user = await getUser(db, id);
      if (!user) throw new Error('This user no longer exists.');
      setActive(!!user.is_active);
      setForm({
        username: user.username, full_name: user.full_name ?? '', email: user.email ?? '', role: user.role,
        password: '', permissions: await getPermissions(db, id, user.role),
      });
    };
    load().catch((e) => setLoadError(errorMessage(e)));
  }, [db, id]);

  if (!form) return <Screen><Message text={loadError} /></Screen>;

  const change = (changes: Partial<UserInput>) => setForm({ ...form, ...changes });
  const roles = ROLES.filter((r) => actor.role === 'admin' || r !== 'admin' || form.role === 'admin');
  const save = () => run(async () => {
    await saveUser(db, actor, form, id);
    router.back();
  });
  const toggleActive = () => run(async () => {
    if (!id) return;
    await setUserActive(db, actor, id, !active);
    router.back();
  });

  return (
    <Screen>
      <Stack.Screen options={{ title: id ? 'Edit user' : 'Add user' }} />
      <Card>
        <Field label="Full name" required value={form.full_name} onChangeText={(full_name) => change({ full_name })} />
        <Field label="Username" required value={form.username} onChangeText={(username) => change({ username })} autoCapitalize="none" autoCorrect={false} />
        <Field label="Email (optional)" value={form.email} onChangeText={(email) => change({ email })} autoCapitalize="none" keyboardType="email-address" />
        <Field
          label={id ? 'New password' : 'Password'} required={!id} value={form.password} onChangeText={(password) => change({ password })}
          secureTextEntry autoCapitalize="none" hint={id ? 'Leave empty to keep the current password' : 'At least 6 characters'}
        />
        <Choice
          label="Role" value={form.role} options={roles.map((value) => ({ value, label: ROLE_LABELS[value] }))}
          onChange={(role: Role) => change({ role, permissions: defaultPermissions(role) })}
        />
      </Card>
      <Card title="Permissions">
        {form.role === 'admin' ? <Body>Admins can do everything.</Body> : PERMISSION_KEYS.map((key) => (
          <Toggle
            key={key}
            label={PERMISSION_LABELS[key]}
            value={form.permissions[key]}
            disabled={actor.role !== 'admin' && !actor.permissions[key] && !form.permissions[key]}
            onChange={(value) => change({ permissions: { ...form.permissions, [key]: value } })}
          />
        ))}
      </Card>
      <Message text={error} />
      <Button title="Save" onPress={save} busy={busy} />
      {id && id !== actor.id ? (
        <Button
          title={active ? 'Disable this user' : 'Enable this user'} variant={active ? 'danger' : 'secondary'}
          onPress={toggleActive} disabled={busy}
        />
      ) : null}
    </Screen>
  );
}
