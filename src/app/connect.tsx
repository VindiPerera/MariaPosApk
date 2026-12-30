import { StatusBar } from 'expo-status-bar';
import { useState } from 'react';
import { parseLink, saveWaiterLink } from '@/services/waiterClient';
import { useApp, useReady } from '@/stores/app';
import { connect, useWaiter } from '@/stores/waiter';
import { Body, Button, Card, Field, Message, Screen, useAction } from '@/ui/components';

export default function ConnectScreen() {
  const { db } = useReady();
  const reload = useApp((s) => s.reload);
  const [address, setAddress] = useState('');
  const [pin, setPin] = useState('');
  const { busy, error, run } = useAction();
  const save = () => run(async () => {
    const link = parseLink(address, pin);
    useWaiter.setState({ menu: await connect(link).getMenu(), drafts: {} }); // also proves that the address and PIN are right
    await saveWaiterLink(db, link);
    await reload();
  });
  return (
    <Screen>
      <StatusBar style="light" />
      <Card title="Connect to the main POS">
        <Body>Join the shop’s Wi-Fi. On the main POS, open Settings, Waiter phones, to see the address and PIN.</Body>
        <Field label="Address" required placeholder="192.168.1.20" value={address} onChangeText={setAddress} keyboardType="numbers-and-punctuation" autoCapitalize="none" autoCorrect={false} />
        <Field label="PIN" required value={pin} onChangeText={setPin} keyboardType="number-pad" secureTextEntry />
        <Message text={error} />
        <Button title="Connect" onPress={save} busy={busy} />
      </Card>
    </Screen>
  );
}
