import { getRandomValues } from 'expo-crypto';
import { useCallback } from 'react';
import { saveSettings } from '@/services/settings';
import { WAITER_PORT } from '@/services/waiterServer';
import { useApp, useReady, useUser } from '@/stores/app';
import { useWaiterOrders } from '@/stores/waiterOrders';
import { BigText } from '@/ui/BigText';
import { Body, Button, Card, Message, Screen, Toggle, useAction } from '@/ui/components';
import { confirm } from '@/ui/confirm';
import { useLoad } from '@/ui/useLoad';
import { Lan } from '../../../modules/lan';

const newPin = () => String(100_000 + (getRandomValues(new Uint32Array(1))[0] % 900_000));

export default function WaiterSettings() {
  const { db, settings } = useReady();
  const user = useUser();
  const reloadApp = useApp((s) => s.reload);
  const { running, error: serverError } = useWaiterOrders();
  const { busy, error, run } = useAction();
  const load = useCallback(async () => Lan?.getAddress() ?? '', []);
  const { data: address, reload } = useLoad(load);
  const on = settings.waiter_api_enabled === '1';
  const save = (changes: Parameters<typeof saveSettings>[2]) => run(async () => { await saveSettings(db, user, changes); await reloadApp(); });

  return (
    <Screen>
      <Card>
        <Toggle
          label="Let waiters send orders" value={on} disabled={busy}
          onChange={(value) => void save(value ? { waiter_api_enabled: '1', waiter_api_pin: settings.waiter_api_pin || newPin() } : { waiter_api_enabled: '0' })}
        />
        <Body>Waiters’ phones must be on the same Wi-Fi. Keep MariaPoS open on this phone; the screen stays on. Start a shift here before taking orders.</Body>
        <Message text={error || serverError} />
      </Card>
      {on ? (
        <Card title="On the waiter’s phone">
          <Body>Open the phone’s browser and go to the web address below. Or install MariaPoS, choose “Use as a waiter phone”, and type the address and the PIN.</Body>
          <BigText label="Web address" value={address ? `http://${address}:${WAITER_PORT}` : 'No Wi-Fi'} />
          <BigText label="Address" value={address || 'No Wi-Fi'} />
          <BigText label="PIN" value={settings.waiter_api_pin} />
          <Message kind="info" text={running ? `Ready for orders (port ${WAITER_PORT}).` : 'Not running.'} />
          <Button title="Check the address again" variant="secondary" onPress={reload} />
          <Button
            title="Change the PIN" variant="danger" disabled={busy}
            onPress={() => confirm('Change the PIN?', 'Every waiter’s phone must be connected again.', 'Change', () => void save({ waiter_api_pin: newPin() }))}
          />
        </Card>
      ) : null}
    </Screen>
  );
}
