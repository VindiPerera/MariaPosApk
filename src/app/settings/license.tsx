import { useState } from 'react';
import { refreshLicense } from '@/services/license';
import { useApp, useReady } from '@/stores/app';
import { Body, Button, Card, Message, Screen, useAction } from '@/ui/components';
import { LicenseForm } from '@/ui/LicenseForm';

export default function LicenseSettings() {
  const { db, license } = useReady();
  const reload = useApp((s) => s.reload);
  const [note, setNote] = useState('');
  const { busy, error, run } = useAction();
  const expiry = license.expiresAt === null ? 'Never expires' : license.expiresAt
    ? `Valid until ${new Date(license.expiresAt).toLocaleDateString()} (${license.daysRemaining} day(s) left)` : '';

  const check = () => run(async () => {
    setNote('');
    const answered = await refreshLicense(db);
    await reload();
    setNote(answered ? 'License is up to date.' : 'Could not check now. The saved license is still used.');
  });

  return (
    <Screen>
      <Card title={license.message}>
        {license.username ? <Body>Account: {license.username}</Body> : null}
        {expiry ? <Body>{expiry}</Body> : null}
        <Message text={error} />
        <Message kind="info" text={note} />
        {license.kind === 'license' ? <Button title="Check now" variant="secondary" onPress={check} busy={busy} /> : null}
      </Card>
      <LicenseForm title={license.kind === 'license' ? 'Use another license' : 'Activate a license'} />
    </Screen>
  );
}
