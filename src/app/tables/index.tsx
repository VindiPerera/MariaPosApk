import { router } from 'expo-router';
import { useCallback, useState } from 'react';
import { formatMoney } from '@/services/money';
import { listTables } from '@/services/tableOrders';
import { useReady } from '@/stores/app';
import { useCart } from '@/stores/cart';
import { Choice, Message, Screen, useAction } from '@/ui/components';
import { ShiftGate } from '@/ui/ShiftGate';
import { TableGrid } from '@/ui/TableGrid';
import { useLoad } from '@/ui/useLoad';

const FILTERS = [{ value: 'all', label: 'All' }, { value: 'free', label: 'Free' }, { value: 'busy', label: 'With an order' }] as const;

export default function TablesScreen() {
  return <ShiftGate><Tables /></ShiftGate>;
}

function Tables() {
  const { db, settings } = useReady();
  const openTable = useCart((s) => s.openTable);
  const [filter, setFilter] = useState<(typeof FILTERS)[number]['value']>('all');
  const load = useCallback(() => listTables(db), [db]);
  const { data, error: loadError } = useLoad(load);
  const { error, run } = useAction();

  const open = (id: number, number: number) => run(async () => {
    await openTable({ id, number });
    router.dismissTo('/billing');
  });
  return (
    <Screen>
      <Choice label="Show" value={filter} options={FILTERS} onChange={setFilter} />
      <Message text={error || loadError} />
      <TableGrid
        tables={(data ?? []).filter((t) => filter === 'all' || (filter === 'busy') === !!t.order_id).map((t) => ({
          id: t.id, number: t.table_number, busy: !!t.order_id, detail: t.order_id ? `${t.items} item(s)` : 'Free',
          amount: t.order_id ? formatMoney(t.amount, settings) : undefined,
        }))}
        onOpen={(t) => void open(t.id, t.number)}
      />
      {data && !data.length ? <Message kind="info" text="There are no tables. An admin can add them in Settings, Restaurant." /> : null}
    </Screen>
  );
}
