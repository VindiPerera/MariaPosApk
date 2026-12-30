import { router } from 'expo-router';
import { useState } from 'react';
import { setUpShop } from '@/services/users';
import { useApp, useReady } from '@/stores/app';
import { Button, Card, Choice, Field, Message, Screen, useAction } from '@/ui/components';
import { Logo } from '@/ui/Logo';

export default function SetupScreen() {
  const { db } = useReady();
  const reload = useApp((s) => s.reload);
  const [form, setForm] = useState({
    shopName: '', currencySymbol: 'Rs.', currencyCode: 'LKR', username: '', password: '', repeat: '',
  });
  const [kind, setKind] = useState<'shop' | 'restaurant'>('shop');
  const { busy, error, run } = useAction();
  const bind = (key: keyof typeof form) => ({
    value: form[key],
    onChangeText: (value: string) => setForm((f) => ({ ...f, [key]: value })),
  });

  const submit = () => run(async () => {
    if (form.password !== form.repeat) throw new Error('The two passwords are not the same.');
    await setUpShop(db, { ...form, restaurant: kind === 'restaurant' });
    await reload();
  });

  return (
    <Screen centered>
      <Logo />
      <Card title="Used MariaPoS on a phone before?">
        <Button title="Restore a backup" variant="secondary" onPress={() => router.push('/restore')} />
      </Card>
      <Card title="Your shop">
        <Field label="Shop name" {...bind('shopName')} />
        <Choice
          label="Type of business" value={kind} onChange={setKind}
          options={[{ value: 'shop', label: 'Shop' }, { value: 'restaurant', label: 'Restaurant or café' }]}
        />
        <Field label="Currency symbol" {...bind('currencySymbol')} />
        <Field label="Currency code" autoCapitalize="characters" maxLength={3} {...bind('currencyCode')} />
      </Card>
      <Card title="Admin login">
        <Field label="Username" autoCapitalize="none" autoCorrect={false} {...bind('username')} />
        <Field label="Password" hint="At least 6 characters. Keep it safe." secureTextEntry autoCapitalize="none" {...bind('password')} />
        <Field label="Repeat password" secureTextEntry autoCapitalize="none" {...bind('repeat')} />
      </Card>
      <Message text={error} />
      <Button title="Finish setup" onPress={submit} busy={busy} />
    </Screen>
  );
}
