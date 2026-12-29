import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { ROLE_LABELS } from '@/services/permissions';
import { listUsers, type User } from '@/services/users';
import { errorMessage, useReady } from '@/stores/app';
import { Button, Message, Row, Screen } from '@/ui/components';

export default function UsersScreen() {
  const { db } = useReady();
  const [users, setUsers] = useState<User[]>([]);
  const [error, setError] = useState('');

  useFocusEffect(useCallback(() => {
    listUsers(db).then(setUsers, (e) => setError(errorMessage(e)));
  }, [db]));

  return (
    <Screen>
      <Button title="Add user" onPress={() => router.push('/users/new')} />
      <Message text={error} />
      {users.map((user) => (
        <Row
          key={user.id}
          icon={user.is_active ? 'person-outline' : 'ban-outline'}
          title={user.full_name || user.username}
          subtitle={`${user.username}  •  ${ROLE_LABELS[user.role]}${user.is_active ? '' : '  •  Disabled'}`}
          onPress={() => router.push(`/users/${user.id}`)}
        />
      ))}
    </Screen>
  );
}
