import { router } from 'expo-router';
import { useState } from 'react';
import { changeOwnPassword } from '@/services/users';
import { useReady, useUser } from '@/stores/app';
import { Button, Card, Field, Message, Screen, useAction } from '@/ui/components';

export default function PasswordScreen() {
  const { db } = useReady();
  const user = useUser();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [repeat, setRepeat] = useState('');
  const { busy, error, run } = useAction();

  const submit = () => run(async () => {
    if (next !== repeat) throw new Error('The two new passwords are not the same.');
    await changeOwnPassword(db, user, current, next);
    router.back();
  });

  return (
    <Screen>
      <Card>
        <Field label="Current password" required value={current} onChangeText={setCurrent} secureTextEntry autoCapitalize="none" />
        <Field label="New password" required value={next} onChangeText={setNext} secureTextEntry autoCapitalize="none" hint="At least 6 characters" />
        <Field label="Repeat new password" required value={repeat} onChangeText={setRepeat} secureTextEntry autoCapitalize="none" />
        <Message text={error} />
        <Button title="Change password" onPress={submit} busy={busy} />
      </Card>
    </Screen>
  );
}
