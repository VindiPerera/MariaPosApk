import { router, useFocusEffect } from 'expo-router';
import { useCallback, useMemo } from 'react';
import { saveWaiterLink } from '@/services/waiterClient';
import { useApp, useReady } from '@/stores/app';
import { connect, useWaiter, useWaiterLink } from '@/stores/waiter';
import { Button, Message, Screen } from '@/ui/components';
import { confirm } from '@/ui/confirm';
import { TableGrid } from '@/ui/TableGrid';
import { useLoad } from '@/ui/useLoad';

export default function WaiterTables() {
  const { db } = useReady();
  const link = useWaiterLink();
  const reloadApp = useApp((s) => s.reload);
  const drafts = useWaiter((s) => s.drafts);
  const client = useMemo(() => connect(link), [link]);
  const { data, error, reload } = useLoad(client.getTables);
  useFocusEffect(useCallback(() => {
    const timer = setInterval(reload, 10_000);
    return () => clearInterval(timer);
  }, [reload]));

  const disconnect = () => confirm('Stop using this as a waiter phone?', 'You need the address and PIN to connect again.', 'Disconnect', () => {
    useWaiter.setState({ menu: null, drafts: {} });
    void saveWaiterLink(db, null).then(reloadApp);
  });
  return (
    <Screen>
      <Message text={error} />
      <TableGrid
        tables={(data ?? []).map((t) => ({
          id: t.id, number: t.number, busy: t.status !== 'free',
          detail: drafts[t.id]?.lines.length ? 'Not sent yet' : t.status === 'free' ? 'Free' : `${t.activeItemCount} item(s)`,
        }))}
        onOpen={(t) => router.push(`/waiter/${t.id}?number=${t.number}`)}
      />
      {data && !data.length ? <Message kind="info" text="The main POS has no tables." /> : null}
      <Button title="Refresh" variant="secondary" onPress={reload} />
      <Button title="Disconnect this phone" variant="secondary" onPress={disconnect} />
    </Screen>
  );
}
