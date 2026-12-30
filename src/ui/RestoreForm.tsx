import type { File } from 'expo-file-system';
import { useState } from 'react';
import type { BackupInfo } from '@/services/backup';
import { useApp, useReady } from '@/stores/app';
import { checkBackup, pickBackup, prepareRestore } from './backupFiles';
import { Body, Button, Card, Field, Message, useAction } from './components';
import { confirm } from './confirm';

/** Chooses a backup, checks its password, and puts it in place of the data on this phone. */
export function RestoreForm({ replaces }: { replaces: boolean }) {
  const { db } = useReady();
  const replaceDatabase = useApp((s) => s.replaceDatabase);
  const [picked, setPicked] = useState<{ file: File; name: string } | null>(null);
  const [password, setPassword] = useState('');
  const [info, setInfo] = useState<BackupInfo | null>(null);
  const { busy, error, run } = useAction();

  const choose = () => run(async () => {
    const file = await pickBackup();
    if (!file) return;
    setPicked(file);
    setInfo(null);
    setPassword('');
  });
  const restore = () => run(async () => replaceDatabase(await prepareRestore(db, picked!.file, password, info!)));
  const ask = () => (replaces ? confirm(
    'Replace everything on this phone?',
    `All data here is deleted and replaced by the backup of ${info!.created_at.slice(0, 16)}. Everything made after that is lost, unless you make a new backup first.`,
    'Replace', () => void restore()) : void restore());

  return (
    <Card title="Restore a backup">
      <Body>{replaces ? 'This replaces all data on this phone with a backup.' : 'Brings back products, sales, customers, users and settings from another phone.'}</Body>
      <Button title={picked ? 'Choose another file' : 'Choose backup file'} variant="secondary" onPress={choose} disabled={busy} />
      {picked ? (
        <>
          <Body>{picked.name}</Body>
          <Field label="Backup password" required secureTextEntry autoCapitalize="none" value={password} editable={!busy} onChangeText={(text) => { setPassword(text); setInfo(null); }} />
          {info ? (
            <>
              <Body>{info.shop || 'Backup'}, made {info.created_at.slice(0, 16).replace('T', ' ')}</Body>
              <Button title="Restore this backup" variant={replaces ? 'danger' : 'primary'} busy={busy} onPress={ask} />
            </>
          ) : <Button title="Check the file" busy={busy} disabled={!password} onPress={() => run(async () => setInfo(await checkBackup(db, picked.file, password)))} />}
        </>
      ) : null}
      <Message text={error} />
    </Card>
  );
}
