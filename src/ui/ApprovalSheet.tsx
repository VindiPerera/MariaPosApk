import { useState } from 'react';
import type { Actor, PermissionKey } from '@/services/permissions';
import { approve } from '@/services/users';
import { useReady } from '@/stores/app';
import { Body, Button, Field, Message, useAction } from './components';
import { Sheet } from './Sheet';

/** A manager allows one thing with their own password, while the cashier stays signed in. */
export function ApprovalSheet({ permission, reason, onApproved, onClose }: {
  permission: PermissionKey; reason: string; onApproved: (approver: Actor) => void; onClose: () => void;
}) {
  const { db } = useReady();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const { busy, error, run } = useAction();
  const submit = () => run(async () => {
    const typed = password;
    setPassword('');
    onApproved(await approve(db, username, typed, permission, reason));
  });
  return (
    <Sheet title="Manager approval" onClose={onClose}>
      <Body>{reason}. A manager must type their login to allow it.</Body>
      <Field label="Manager username" required value={username} onChangeText={setUsername} autoCapitalize="none" autoCorrect={false} />
      <Field label="Manager password" required value={password} onChangeText={setPassword} secureTextEntry autoCapitalize="none" onSubmitEditing={submit} />
      <Message text={error} />
      <Button title="Approve" onPress={submit} busy={busy} />
    </Sheet>
  );
}
