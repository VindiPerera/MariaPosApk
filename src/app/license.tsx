import { router } from 'expo-router';
import { TRIAL_PERIOD_DAYS } from '@/config/app';
import { startTrial } from '@/services/license';
import { BUSINESSES, useApp, useReady } from '@/stores/app';
import { Body, Button, Card, Choice, Message, Screen, useAction } from '@/ui/components';
import { LicenseForm } from '@/ui/LicenseForm';
import { Logo } from '@/ui/Logo';

export default function LicenseScreen() {
  const { db, license, needsSetup, settings } = useReady();
  const { business, setBusiness } = useApp();
  // A phone that was set up before already knows
  const restaurant = needsSetup ? business === 'restaurant' : settings.restaurant_mode === '1';
  const reload = useApp((s) => s.reload);
  const { busy, error, run } = useAction();

  return (
    <Screen centered>
      <Logo />
      {license.kind === 'none' ? null : <Message text={`${license.message}. Sign in with an active license to continue.`} />}
      {needsSetup ? <Card><Choice label="Type of business" value={business} options={BUSINESSES} onChange={setBusiness} /></Card> : null}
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
      {restaurant ? <Card title="Is this a waiter's phone?">
        <Body>It only takes table orders for the main POS on the same Wi-Fi, and needs no license.</Body>
        <Button title="Use as a waiter phone" variant="secondary" onPress={() => router.push('/connect')} />
      </Card> : null}
    </Screen>
  );
}
