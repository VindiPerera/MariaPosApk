import { LimitNotice } from '@/ui/LimitNotice';
import { useEffect, useState } from 'react';
import { getAuditLog, type AuditEntry } from '@/services/audit';
import { errorMessage, useReady, useUser } from '@/stores/app';
import { Body, Card, Field, Message, Screen } from '@/ui/components';

export default function AuditScreen() {
  const { db } = useReady();
  const { salesLimit } = useUser();
  const [search, setSearch] = useState('');
  const [entries, setEntries] = useState<AuditEntry[]>([]);
  const [error, setError] = useState('');

  useEffect(() => {
    let current = true; // ignore answers for an older search
    getAuditLog(db, search, 200, salesLimit).then(
      (rows) => { if (current) setEntries(rows); },
      (e) => { if (current) setError(errorMessage(e)); },
    );
    return () => { current = false; };
  }, [db, search, salesLimit]);

  return (
    <Screen>
      <Field label="Search" value={search} onChangeText={setSearch} autoCapitalize="none" autoCorrect={false} hint="Shows the latest 200 matches" />
      <Message text={error} />
      <LimitNotice />
      {entries.length ? entries.map((entry) => (
        <Card key={entry.id} title={entry.action.replace(/_/g, ' ')}>
          <Body>{[entry.created_at, entry.username, entry.details].filter(Boolean).join('  •  ')}</Body>
        </Card>
      )) : <Message kind="info" text="Nothing found." />}
    </Screen>
  );
}
