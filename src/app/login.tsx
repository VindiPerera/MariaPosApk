import { router } from 'expo-router';
import { useRef, useState } from 'react';
import { login } from '@/services/users';
import { useApp, useReady } from '@/stores/app';
import { Button, Card, Field, Message, Screen, useAction } from '@/ui/components';
import { Logo } from '@/ui/Logo';

const MAX_FAILURES = 5;
const LOCK_SECONDS = 30;

export default function LoginScreen() {
  const { db, settings, license } = useReady();
  const signIn = useApp((s) => s.signIn);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const { busy, error, run } = useAction();
  const failures = useRef(0);
  const lockedUntil = useRef(0);

  const submit = () => run(async () => {
    const wait = Math.ceil((lockedUntil.current - Date.now()) / 1000);
    if (wait > 0) throw new Error(`Too many wrong tries. Wait ${wait} seconds.`);
    if (!username.trim() || !password) throw new Error('Enter your username and password.');
    const user = await login(db, username, password);
    setPassword('');
    if (!user) {
      failures.current += 1;
      if (failures.current % MAX_FAILURES === 0) lockedUntil.current = Date.now() + LOCK_SECONDS * 1000;
      throw new Error('Invalid username or password.');
    }
    signIn(user);
  });

  return (
    <Screen centered>
      <Logo />
      <Card title={settings.bill_name || 'Sign in'}>
        <Field label="Username" required value={username} onChangeText={setUsername} autoCapitalize="none" autoCorrect={false} />
        <Field
          label="Password" required value={password} onChangeText={setPassword} secureTextEntry autoCapitalize="none"
          returnKeyType="go" onSubmitEditing={submit}
        />
        <Message text={error} />
        <Button title="Sign in" onPress={submit} busy={busy} />
        <Button title="Forgot password?" variant="secondary" onPress={() => router.push('/forgot')} disabled={busy} />
      </Card>
      {license.kind === 'trial' ? <Message kind="info" text={`Free trial: ${license.daysRemaining} day(s) left.`} /> : null}
    </Screen>
  );
}
