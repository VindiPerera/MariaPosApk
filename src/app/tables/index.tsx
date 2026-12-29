import { router } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { formatMoney } from '@/services/money';
import { listTables } from '@/services/tableOrders';
import { useReady } from '@/stores/app';
import { useCart } from '@/stores/cart';
import { Choice, Message, Screen, useAction } from '@/ui/components';
import { ShiftGate } from '@/ui/ShiftGate';
import { colors, space, useAccent } from '@/ui/theme';
import { useLoad } from '@/ui/useLoad';

const FILTERS = [{ value: 'all', label: 'All' }, { value: 'free', label: 'Free' }, { value: 'busy', label: 'With an order' }] as const;

export default function TablesScreen() {
  return <ShiftGate><Tables /></ShiftGate>;
}

function Tables() {
  const { db, settings } = useReady();
  const accent = useAccent();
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
      <View style={styles.grid}>
        {data?.filter((t) => filter === 'all' || (filter === 'busy') === !!t.order_id).map((t) => (
          <Pressable
            key={t.id} onPress={() => void open(t.id, t.table_number)} accessibilityRole="button"
            style={({ pressed }) => [styles.table, t.order_id ? { borderColor: accent, borderWidth: 2 } : null, pressed && { opacity: 0.6 }]}
          >
            <Text style={styles.number}>Table {t.table_number}</Text>
            <Text style={styles.detail}>{t.order_id ? `${t.items} item(s)` : 'Free'}</Text>
            {t.order_id ? <Text style={[styles.detail, { color: accent }]}>{formatMoney(t.amount, settings)}</Text> : null}
          </Pressable>
        ))}
      </View>
      {data && !data.length ? <Message kind="info" text="There are no tables. An admin can add them in Settings, Restaurant." /> : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  table: {
    flexGrow: 1, flexBasis: 100, minHeight: 90, borderRadius: 12, borderWidth: 1, borderColor: colors.border,
    backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center', gap: 4, padding: space.sm,
  },
  number: { fontSize: 17, fontWeight: '700', color: colors.text },
  detail: { fontSize: 13, color: colors.textMuted },
});
