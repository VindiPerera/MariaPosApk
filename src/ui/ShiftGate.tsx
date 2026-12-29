import { useCallback, useState, type ReactNode } from 'react';
import { parseNumber } from '@/services/numbers';
import { getOpenShift, startShift } from '@/services/shifts';
import { useReady, useUser } from '@/stores/app';
import { Body, Button, Card, Field, Message, Screen, useAction } from './components';
import { useLoad } from './useLoad';

/** Shows its content only while the signed-in person has an open shift, and otherwise lets them start one. */
export function ShiftGate({ children }: { children: ReactNode }) {
  const { db } = useReady();
  const user = useUser();
  const [cash, setCash] = useState('');
  const load = useCallback(async () => ({ shift: await getOpenShift(db, user.id) }), [db, user.id]);
  const { data, error: loadError, reload } = useLoad(load);
  const { busy, error, run } = useAction();

  if (data?.shift) return children;
  if (!data) return <Screen><Message text={loadError} /></Screen>;
  return (
    <Screen>
      <Card title="Start your shift">
        <Body>Count the cash in the drawer before the first sale.</Body>
        <Field label="Cash in the drawer" value={cash} onChangeText={setCash} keyboardType="decimal-pad" placeholder="0" />
        <Message text={error} />
        <Button
          title="Start shift" busy={busy}
          onPress={() => run(async () => { await startShift(db, user, parseNumber(cash, 'Cash')); reload(); })}
        />
      </Card>
    </Screen>
  );
}
