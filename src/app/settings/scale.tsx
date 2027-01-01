import { useCallback, useState } from 'react';
import { formatQuantity } from '@/services/numbers';
import { saveSettings } from '@/services/settings';
import { useApp, useReady, useUser } from '@/stores/app';
import { useScale } from '@/stores/scale';
import { BigText } from '@/ui/BigText';
import { Body, Button, Card, Choice, Field, Message, Screen, Toggle, useAction } from '@/ui/components';
import { useLoad } from '@/ui/useLoad';
import { Lan } from '../../../modules/lan';

const UNITS = [{ value: 'kg', label: 'Kilograms (kg)' }, { value: 'g', label: 'Grams (g)' }] as const;

export default function ScaleSettings() {
  const { db, settings } = useReady();
  const user = useUser();
  const reloadApp = useApp((s) => s.reload);
  const scale = useScale();
  const [on, setOn] = useState(settings.scale_enabled === '1');
  const [port, setPort] = useState(settings.scale_port);
  const [unit, setUnit] = useState(settings.scale_unit);
  const { busy, error, run } = useAction();
  const { data: address, reload } = useLoad(useCallback(async () => Lan?.getAddress() ?? '', []));
  const save = () => run(async () => {
    await saveSettings(db, user, { scale_enabled: on ? '1' : '0', scale_port: port, scale_unit: unit });
    await reloadApp();
    reload();
  });
  return (
    <Screen>
      <Card>
        <Toggle label="Read weights from a network scale" value={on} onChange={setOn} />
        <Field label="Port" value={port} onChangeText={setPort} keyboardType="number-pad" />
        <Choice label="Unit, when the scale does not send one" value={unit} options={UNITS} onChange={setUnit} />
        <Body>Products sold by the kilogram then get their quantity from the scale. Check it and press OK.</Body>
        <Message text={error || scale.error} />
        <Button title="Save" onPress={save} busy={busy} />
      </Card>
      {settings.scale_enabled === '1' ? (
        <Card title="On the scale or its network adapter">
          <Body>It must be on the same Wi-Fi, work as a TCP client, and connect to:</Body>
          <BigText label="Address" value={address || 'No Wi-Fi'} />
          <BigText label="Port" value={settings.scale_port} />
          <Message kind="info" text={scale.connected ? `Scale connected.${scale.weight === null ? '' : ` Last weight: ${formatQuantity(scale.weight)} kg`}` : scale.running ? 'Waiting for the scale.' : 'Not running.'} />
        </Card>
      ) : null}
    </Screen>
  );
}
