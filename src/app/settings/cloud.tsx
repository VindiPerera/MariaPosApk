import { useCallback } from 'react';
import { saveSettings } from '@/services/settings';
import { acceptAccount, getChangedAccount, STEP_LABELS } from '@/services/sync';
import { useApp, useReady, useUser } from '@/stores/app';
import { describeSync, useSync } from '@/stores/sync';
import { Body, Button, Card, Message, Screen, Toggle, useAction } from '@/ui/components';
import { confirm } from '@/ui/confirm';
import { useLoad } from '@/ui/useLoad';

export default function CloudSettings() {
  const { db, settings, license } = useReady();
  const user = useUser();
  const reloadApp = useApp((s) => s.reload);
  const { busy, status, syncNow } = useSync();
  const { error, run } = useAction();
  const load = useCallback(() => getChangedAccount(db), [db]);
  const { data: changed, reload } = useLoad(load);
  const licensed = license.kind === 'license' && license.valid;

  const useNewAccount = () => confirm(
    `Use the account ${changed!.to}?`,
    `Everything on this phone goes to ${changed!.to}, and its data comes here. Only continue if both belong to the same shop.`,
    'Continue', () => void run(async () => { await acceptAccount(db); reload(); await syncNow(); }));

  if (!licensed) return <Screen><Message kind="info" text="Cloud sync and SMS need an active license. Sign in under Settings, License." /></Screen>;
  return (
    <Screen>
      <Card title="Cloud sync">
        <Body>Sales, products, stock, customers and money go to your shop’s cloud account and to your other devices.</Body>
        <Toggle
          label="Sync automatically" value={settings.cloud_auto_sync === '1'}
          onChange={(on) => void run(async () => { await saveSettings(db, user, { cloud_auto_sync: on ? '1' : '0' }); await reloadApp(); })}
        />
        {status ? <Message kind={status.ok ? 'info' : 'error'} text={describeSync(status)} /> : <Message kind="info" text="Not synced yet." />}
        {status && !status.ok && status.lastOk ? <Message kind="info" text={`Last worked ${status.lastOk.slice(0, 16).replace('T', ' ')}`} /> : null}
        <Message text={error} />
        {changed ? (
          <>
            <Message text={`This phone was synced with the account ${changed.from}. Now ${changed.to} is signed in.`} />
            <Button title={`Use ${changed.to}`} variant="danger" busy={busy} onPress={useNewAccount} />
          </>
        ) : <Button title="Sync now" busy={busy} onPress={() => void run(syncNow)} />}
      </Card>
      {status?.steps ? (
        <Card title="What was synced">
          {Object.entries(STEP_LABELS).map(([key, label]) => {
            const step = status.steps![key];
            return step && step !== 'ok' ? <Message key={key} text={`✖  ${label}: ${step}`} /> : <Body key={key}>{step ? '✔' : '—'}  {label}{step ? '' : ': not run'}</Body>;
          })}
        </Card>
      ) : null}
      <Card title="SMS">
        <Body>
          {settings.sms_enabled === '1'
            ? `${settings.sms_credits_remaining} SMS left. A customer with a phone number on the bill gets the bill by SMS when it syncs.`
            : 'SMS is not turned on for this shop. Ask your MariaPoS provider.'}
        </Body>
        {settings.sms_enabled === '1' ? (
          <Toggle
            label="Also send an SMS when a customer pays on credit" value={settings.sms_credit_payment_enabled === '1'}
            onChange={(on) => void run(async () => { await saveSettings(db, user, { sms_credit_payment_enabled: on ? '1' : '0' }); await reloadApp(); })}
          />
        ) : null}
      </Card>
    </Screen>
  );
}
