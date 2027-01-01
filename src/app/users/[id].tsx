import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import {
  defaultPermissions, PERMISSION_KEYS, PERMISSION_LABELS, ROLE_LABELS, ROLES, type Role,
} from '@/services/permissions';
import { parseNumber } from '@/services/numbers';
import { toSalesLimit, type SalesLimit } from '@/services/salesLimit';
import { deleteUser, getPermissions, getUser, listUsers, saveUser, setUserActive, type User, type UserInput } from '@/services/users';
import { errorMessage, useReady, useUser } from '@/stores/app';
import { Body, Button, Card, Choice, Field, Message, Row, Screen, Toggle, useAction } from '@/ui/components';
import { confirm } from '@/ui/confirm';
import { Sheet } from '@/ui/Sheet';

const LIMITS = [{ value: 'all', label: 'All bills' }, { value: 'max', label: 'Only up to' }, { value: 'min', label: 'Only above' }, { value: 'daily', label: 'First bills of each day' }] as const;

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
  const [limit, setLimit] = useState<{ mode: SalesLimit['mode'] | 'all'; amount: string }>({ mode: 'all', amount: '' });
  const [others, setOthers] = useState<User[] | null>(null);
  const [loadError, setLoadError] = useState('');
  const { busy, error, run } = useAction();

  useEffect(() => {
    if (!id) return;
    const load = async () => {
      const user = await getUser(db, id);
      if (!user) throw new Error('This user no longer exists.');
      setActive(!!user.is_active);
      const saved = toSalesLimit(user.sales_view_mode, user.sales_view_limit);
      setLimit({ mode: saved?.mode ?? 'all', amount: saved ? String(saved.limit) : '' });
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
  const maySetLimit = !actor.salesLimit && id !== actor.id;
  const save = () => run(async () => {
    const salesLimit = limit.mode === 'all' ? null : { mode: limit.mode, limit: parseNumber(limit.amount, 'Bill amount', 99_999_999) };
    await saveUser(db, actor, { ...form, ...(maySetLimit ? { salesLimit } : {}) }, id);
    router.back();
  });
  const toggleActive = () => run(async () => {
    if (!id) return;
    await setUserActive(db, actor, id, !active);
    router.back();
  });

  const remove = () => confirm(`Delete ${form.username}?`, 'This cannot be undone.', 'Delete', () => void run(async () => {
    if (!id) return;
    if (await deleteUser(db, actor, id)) router.back();
    else setOthers((await listUsers(db)).filter((u) => u.id !== id));
  }));
  const moveAndDelete = (to: User) => confirm(
    `Move everything to ${to.username}?`, `All bills, shifts and other records of ${form.username} will belong to ${to.username}. Then ${form.username} is deleted. This cannot be undone.`,
    'Move and delete', () => void run(async () => { setOthers(null); if (id) await deleteUser(db, actor, id, to.id); router.back(); }));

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
      {maySetLimit ? (
        <Card title="Bills this user can see">
          <Choice label="In reports, sales history, customers and bank" value={limit.mode} options={LIMITS} onChange={(mode) => setLimit({ ...limit, mode })} />
          {limit.mode === 'all' ? null : <Field label={limit.mode === 'daily' ? 'Total for each day' : 'Bill amount'} required value={limit.amount} onChangeText={(amount) => setLimit({ ...limit, amount })} keyboardType="decimal-pad" />}
          <Body>Billing and returns still work with every bill. A change counts from the next sign in.</Body>
        </Card>
      ) : null}
      <Message text={error} />
      <Button title="Save" onPress={save} busy={busy} />
      {id && id !== actor.id ? (
        <Button
          title={active ? 'Disable this user' : 'Enable this user'} variant={active ? 'danger' : 'secondary'}
          onPress={toggleActive} disabled={busy}
        />
      ) : null}
      {id && id !== actor.id ? <Button title="Delete this user" variant="danger" onPress={remove} disabled={busy} /> : null}
      {others ? (
        <Sheet title={`Who takes over the records of ${form.username}?`} onClose={() => setOthers(null)}>
          <Body>This user has bills or other records. They must belong to someone else before the user can be deleted.</Body>
          {others.map((u) => <Row key={u.id} icon="person-outline" title={u.username} subtitle={u.full_name ?? ''} onPress={() => moveAndDelete(u)} />)}
        </Sheet>
      ) : null}
    </Screen>
  );
}
