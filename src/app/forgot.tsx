import { router } from 'expo-router';
import { useCallback, useState } from 'react';
import { getOwnerName, verifyOwner } from '@/services/license';
import { resetPassword } from '@/services/users';
import { useApp, useReady } from '@/stores/app';
import { Body, Button, Card, Field, Message, Screen, useAction } from '@/ui/components';
import { useLoad } from '@/ui/useLoad';

export default function ForgotPasswordScreen() {
  const { db } = useReady();
  const reload = useApp((s) => s.reload);
  const { data: owner } = useLoad(useCallback(() => getOwnerName(db), [db]));
  const [form, setForm] = useState({ license: '', username: '', next: '', repeat: '' });
  const bind = (key: keyof typeof form) => ({ value: form[key], onChangeText: (value: string) => setForm({ ...form, [key]: value }), autoCapitalize: 'none' as const });
  const [done, setDone] = useState(false);
  const { busy, error, run } = useAction();
  const submit = () => run(async () => {
    if (!form.license || !form.username.trim() || !form.next) throw new Error('Fill in every field.');
    if (form.next.length < 6) throw new Error('The password must be at least 6 characters.');
    if (form.next !== form.repeat) throw new Error('The two new passwords are not the same.');
    await verifyOwner(db, form.license);
    await resetPassword(db, form.username, form.next);
    await reload();
    setDone(true);
  });

  if (owner === null) return <Screen>{null}</Screen>;
  return (
    <Screen>
      {done ? (
        <Card title="Password changed">
          <Body>Sign in with the new password.</Body>
          <Button title="Go to sign in" onPress={() => router.back()} />
        </Card>
      ) : owner ? (
        <Card title="Set a new password">
          <Body>The owner of the shop must confirm this with the license password for “{owner}”. This needs the internet.</Body>
          <Field label="License password" required secureTextEntry {...bind('license')} />
          <Field label="Username to change" required autoCorrect={false} {...bind('username')} />
          <Field label="New password" required secureTextEntry hint="At least 6 characters" {...bind('next')} />
          <Field label="Repeat new password" required secureTextEntry {...bind('repeat')} />
          <Message text={error} />
          <Button title="Change password" onPress={submit} busy={busy} />
        </Card>
      ) : (
        <Card title="Ask an admin">
          <Body>An admin can set a new password for you under Users.</Body>
          <Body>If the admin password is lost: resetting it needs a license account, and this phone is on a free trial. Contact your MariaPoS provider.</Body>
        </Card>
      )}
    </Screen>
  );
}
