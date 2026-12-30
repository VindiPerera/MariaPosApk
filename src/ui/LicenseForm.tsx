import { useState } from 'react';
import { DEFAULT_CLOUD_URL } from '@/config/app';
import { activateLicense } from '@/services/license';
import { useApp, useReady } from '@/stores/app';
import { Button, Card, Field, Message, useAction } from './components';

export function LicenseForm({ title }: { title: string }) {
  const { db } = useReady();
  const reload = useApp((s) => s.reload);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [server, setServer] = useState(DEFAULT_CLOUD_URL);
  const [showServer, setShowServer] = useState(false);
  const { busy, error, run } = useAction();

  const submit = () => run(async () => {
    await activateLicense(db, username, password, server);
    setPassword('');
    await reload();
  });

  return (
    <Card title={title}>
      <Field label="License username" required value={username} onChangeText={setUsername} autoCapitalize="none" autoCorrect={false} />
      <Field label="License password" required value={password} onChangeText={setPassword} secureTextEntry autoCapitalize="none" />
      {showServer ? (
        <Field label="Server address" required value={server} onChangeText={setServer} autoCapitalize="none" autoCorrect={false} keyboardType="url" />
      ) : null}
      <Message text={error} />
      <Button title="Activate" onPress={submit} busy={busy} />
      {showServer ? null : (
        <Button title="Use a different server" variant="secondary" onPress={() => setShowServer(true)} />
      )}
    </Card>
  );
}
