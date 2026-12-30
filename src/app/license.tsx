import { router } from 'expo-router';
import { TRIAL_PERIOD_DAYS } from '@/config/app';
import { startTrial } from '@/services/license';
import { useApp, useReady } from '@/stores/app';
import { Body, Button, Card, Message, Screen, useAction } from '@/ui/components';
import { LicenseForm } from '@/ui/LicenseForm';
import { Logo } from '@/ui/Logo';

export default function LicenseScreen() {
  const { db, license } = useReady();
  const reload = useApp((s) => s.reload);
  const { busy, error, run } = useAction();

  return (
    <Screen centered>
      <Logo />
      {license.kind === 'none' ? null : <Message text={`${license.message}. Sign in with an active license to continue.`} />}
      <LicenseForm title="Activate this phone" />
      {license.trialAvailable ? (
        <Card title="No license yet?">
          <Body>Try every feature free for {TRIAL_PERIOD_DAYS} days.</Body>
          <Message text={error} />
          <Button
            title="Start free trial"
            variant="secondary"
            busy={busy}
            onPress={() => run(async () => { await startTrial(db); await reload(); })}
          />
        </Card>
      ) : null}
      <Card title="Is this a waiter's phone?">
        <Body>It only takes table orders for the main POS on the same Wi-Fi, and needs no license.</Body>
        <Button title="Use as a waiter phone" variant="secondary" onPress={() => router.push('/connect')} />
      </Card>
    </Screen>
  );
}
