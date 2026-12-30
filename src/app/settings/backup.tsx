import type { File } from 'expo-file-system';
import { useState } from 'react';
import { MIN_BACKUP_PASSWORD, saveBackupTime } from '@/services/backup';
import { useApp, useReady, useUser } from '@/stores/app';
import { createBackup, saveBackup, shareBackup } from '@/ui/backupFiles';
import { Body, Button, Card, Field, Message, Screen, useAction } from '@/ui/components';
import { RestoreForm } from '@/ui/RestoreForm';

export default function BackupSettings() {
  const { db, settings } = useReady();
  const user = useUser();
  const reload = useApp((s) => s.reload);
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [saved, setSaved] = useState(false);
  const { busy, error, run } = useAction();

  const make = () => run(async () => {
    if (password !== repeat) throw new Error('The two passwords are not the same.');
    setFile(await createBackup(db, user, password, settings.bill_name));
    setSaved(false);
    setPassword('');
    setRepeat('');
  });
  const keep = (work: (backup: File) => Promise<boolean | void>) => run(async () => {
    if ((await work(file!)) === false) return;
    await saveBackupTime(db);
    await reload();
    setSaved(true);
  });

  return (
    <Screen>
      <Card title="Make a backup">
        <Body>One file with everything on this phone: products, photos, sales, customers, money, users and settings. Keep it somewhere else, such as Google Drive or a computer.</Body>
        <Message kind="info" text={settings.last_backup_at ? `Last backup: ${settings.last_backup_at.slice(0, 16).replace('T', ' ')}` : 'No backup yet.'} />
        {file ? (
          <>
            <Body>Ready: {file.name}</Body>
            {saved ? <Message kind="info" text="Check that the file has arrived where you sent it." /> : <Message text="Not safe yet: send it or save it now." />}
            <Button title="Send it (Drive, WhatsApp, email)" busy={busy} onPress={() => keep(shareBackup)} />
            <Button title="Save it in a folder" variant="secondary" disabled={busy} onPress={() => keep(saveBackup)} />
          </>
        ) : (
          <>
            <Field label="Backup password" required hint={`At least ${MIN_BACKUP_PASSWORD} characters. Write it down: without it, nobody can open the backup.`} secureTextEntry autoCapitalize="none" value={password} onChangeText={setPassword} />
            <Field label="Repeat password" required secureTextEntry autoCapitalize="none" value={repeat} onChangeText={setRepeat} />
            <Button title="Make backup" busy={busy} onPress={make} />
          </>
        )}
        <Message text={error} />
      </Card>
      <RestoreForm replaces />
    </Screen>
  );
}
