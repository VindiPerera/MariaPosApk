import { useLocalSearchParams } from 'expo-router';
import { useCallback } from 'react';
import { shiftHtml } from '@/services/receipt';
import { getShiftSummary } from '@/services/shifts';
import { useReady } from '@/stores/app';
import { Button, Message, Screen, useAction } from '@/ui/components';
import { printReceipt, shareHtml } from '@/ui/print';
import { ShiftReport } from '@/ui/ShiftReport';
import { useLoad } from '@/ui/useLoad';

export default function ShiftScreen() {
  const id = Number(useLocalSearchParams<{ id: string }>().id);
  const { db, settings } = useReady();
  const load = useCallback(() => getShiftSummary(db, id), [db, id]);
  const { data: shift, error: loadError } = useLoad(load);
  const { busy, error, run } = useAction();
  if (!shift) return <Screen><Message text={loadError} /></Screen>;
  return (
    <Screen>
      <ShiftReport shift={shift} />
      <Message text={error} />
      <Button title="Print" onPress={() => run(async () => { await printReceipt(shiftHtml(shift, settings), settings); })} busy={busy} />
      <Button title="Share as PDF" variant="secondary" onPress={() => run(() => shareHtml(shiftHtml(shift, settings), settings, 5))} disabled={busy} />
    </Screen>
  );
}
