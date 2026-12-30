import { router } from 'expo-router';
import { useCallback, useState } from 'react';
import { FlatList, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { formatMoney } from '@/services/money';
import { can } from '@/services/permissions';
import { listCashiers, listSales, PAYMENT_LABELS } from '@/services/sales';
import { useReady, useUser } from '@/stores/app';
import { AmountRow } from '@/ui/AmountRow';
import { Card, Choice, Field, Message, Row } from '@/ui/components';
import { ShareTables } from '@/ui/ShareTables';
import { space } from '@/ui/theme';
import { useLoad } from '@/ui/useLoad';
import { usePeriod } from '@/ui/usePeriod';

const PAGE = 50;

export default function SalesScreen() {
  const { db, settings } = useReady();
  const user = useUser();
  const insets = useSafeAreaInsets();
  const [search, setSearch] = useState('');
  const [limit, setLimit] = useState(PAGE);
  const { from, to, valid, picker } = usePeriod('today', () => setLimit(PAGE));
  const seesAll = can(user, 'can_view_reports');
  const [cashier, setCashier] = useState('');
  const { data: cashiers } = useLoad(useCallback(async () => (seesAll ? listCashiers(db) : []), [db, seesAll]));
  const cashierId = Number(cashier) || null;
  const load = useCallback(
    async () => (valid ? listSales(db, user, { from, to, search, cashierId }, limit) : null), [db, user, from, to, search, cashierId, limit, valid]);
  const table = async () => {
    const { rows, totals } = await listSales(db, user, { from, to, search, cashierId }, 20_000);
    return [{
      title: 'Bills',
      columns: [{ label: 'Bill', kind: 'text' as const }, { label: 'Date', kind: 'text' as const }, { label: 'Cashier', kind: 'text' as const }, { label: 'Customer', kind: 'text' as const },
        { label: 'Paid by', kind: 'text' as const }, { label: 'Refunded', kind: 'money' as const }, { label: 'Total', kind: 'money' as const }],
      rows: rows.map((s) => [s.invoice_number, s.sale_date, s.cashier, s.customer_name ?? '', PAYMENT_LABELS[s.payment_method], s.refunded, s.total_amount]),
      total: ['Total', '', '', '', '', totals.refunded, totals.total],
    }];
  };
  const { data, error } = useLoad(load, { live: true });

  return (
    <FlatList
      data={data?.rows ?? []}
      keyExtractor={(sale) => String(sale.id)}
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={[styles.list, { paddingBottom: insets.bottom + space.lg }]}
      onEndReached={() => { if (data && data.rows.length >= limit) setLimit(limit + PAGE); }}
      renderItem={({ item }) => (
        <Row
          icon="receipt-outline" onPress={() => router.push(`/billing/bill/${item.id}?copy=1`)}
          title={`${formatMoney(item.total_amount, settings)}${item.refunded > 0 ? (item.refunded >= item.total_amount ? '  (refunded)' : '  (part refunded)') : ''}`}
          subtitle={[item.invoice_number, item.sale_date, PAYMENT_LABELS[item.payment_method], item.table_number && `Table ${item.table_number}`,
            item.customer_name, item.cashier].filter(Boolean).join('  •  ')}
        />
      )}
      ListHeaderComponent={
        <View style={styles.header}>
          <Field label="Search bill number, customer or phone" value={search} onChangeText={setSearch} autoCorrect={false} autoCapitalize="none" />
          {picker}
          {cashiers && cashiers.length > 1 ? (
            <Choice label="Cashier" value={cashier} onChange={setCashier} options={[{ value: '', label: 'Everyone' }, ...cashiers.map((c) => ({ value: String(c.id), label: c.name }))]} />
          ) : null}
          <Message text={valid ? error : ''} />
          {seesAll ? null : <Message kind="info" text="You see your own bills. Type a full bill number to open any other bill." />}
          {data ? (
            <Card title={`${data.totals.count} bill(s)`}>
              <AmountRow label="Sales" amount={data.totals.total} />
              {data.totals.refunded > 0 ? <AmountRow label="Refunded on these bills" amount={-data.totals.refunded} /> : null}
              <AmountRow label="Net" amount={data.totals.total - data.totals.refunded} strong />
            </Card>
          ) : null}
          {seesAll && data?.rows.length ? <ShareTables title="Sales history" period={from === to ? from : `${from} to ${to}`} load={table} /> : null}
        </View>
      }
      ListEmptyComponent={data ? <Message kind="info" text="No bills found." /> : undefined}
    />
  );
}

const styles = StyleSheet.create({
  list: { padding: space.md, gap: space.sm, width: '100%', maxWidth: 672, alignSelf: 'center' },
  header: { gap: space.md, marginBottom: space.sm },
});
