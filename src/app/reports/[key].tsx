import { Stack, useLocalSearchParams } from 'expo-router';
import { useCallback, useMemo } from 'react';
import { FlatList, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { reportHtml } from '@/services/receipt';
import { formatCell, getReport, isReportKey, REPORTS, reportCsv, type Cell, type ReportKey, type Table } from '@/services/reports';
import type { Settings } from '@/services/settings';
import { useReady, useUser } from '@/stores/app';
import { Button, Message, Screen, useAction } from '@/ui/components';
import { dayFromToday } from '@/ui/dates';
import { printHtml, shareA4, shareCsv } from '@/ui/print';
import { Text } from '@/ui/Text';
import { Bars } from '@/ui/Bars';
import { colors, space } from '@/ui/theme';
import { useLoad } from '@/ui/useLoad';
import { usePeriod } from '@/ui/usePeriod';

export default function ReportScreen() {
  const { key } = useLocalSearchParams<{ key: string }>();
  return isReportKey(key) ? <Report reportKey={key} /> : <Screen><Message text="This report does not exist." /></Screen>;
}

type Item = { table: Table } & ({ kind: 'title' } | { kind: 'bars' } | { kind: 'empty' } | { kind: 'row'; cells: Cell[] } | { kind: 'total'; cells: Cell[] });

function Report({ reportKey }: { reportKey: ReportKey }) {
  const { title, dated } = REPORTS[reportKey];
  const { db, settings } = useReady();
  const user = useUser();
  const insets = useSafeAreaInsets();
  const { from, to, valid, picker } = usePeriod('today');
  // The days are kept with the numbers, so a print never shows other days than its numbers
  const { data, error } = useLoad(useCallback(
    async () => (valid || !dated ? { from, to, tables: await getReport(db, user, reportKey, { from, to }) } : null), [db, user, reportKey, dated, from, to, valid]));
  const { busy, error: shareError, run } = useAction();
  const items = useMemo(() => (data?.tables ?? []).flatMap((table): Item[] => [
    { kind: 'title', table },
    ...(table.chart && table.rows.length > 1 ? [{ kind: 'bars', table } as Item] : []),
    ...(table.rows.length ? table.rows.map((cells): Item => ({ kind: 'row', table, cells })) : [{ kind: 'empty', table } as Item]),
    ...(table.total && table.rows.length ? [{ kind: 'total', table, cells: table.total } as Item] : []),
  ]), [data]);
  const period = !data ? '' : !dated ? dayFromToday() : data.from === data.to ? data.from : `${data.from} to ${data.to}`;
  const html = () => reportHtml(title, period, data!.tables, settings);

  return (
    <>
      <Stack.Screen options={{ title }} />
      <FlatList
        data={items}
        keyExtractor={(_, i) => String(i)}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[styles.list, { paddingBottom: insets.bottom + space.lg }]}
        renderItem={({ item }) => <ReportItem item={item} settings={settings} />}
        ListHeaderComponent={(
          <View style={styles.header}>
            {dated ? picker : null}
            <Message text={error || shareError} />
            {data ? (
              <>
                <Button title="Share as PDF" onPress={() => run(() => shareA4(html()))} busy={busy} />
                <Button title="Share for Excel (CSV)" variant="secondary" disabled={busy} onPress={() => run(() => shareCsv(`${title} ${period}`, reportCsv(`${title} ${period}`, data.tables)))} />
                <Button title="Print" variant="secondary" disabled={busy} onPress={() => run(async () => { await printHtml(html()); })} />
              </>
            ) : null}
          </View>
        )}
      />
    </>
  );
}

function ReportItem({ item, settings }: { item: Item; settings: Settings }) {
  const { table } = item;
  if (item.kind === 'title') {
    return (
      <View style={styles.titleBox}>
        <Text style={styles.title} accessibilityRole="header">{table.title}</Text>
        {table.note ? <Text style={styles.small}>{table.note}</Text> : null}
      </View>
    );
  }
  if (item.kind === 'bars') return <Bars table={table} at={table.chart!} settings={settings} />;
  if (item.kind === 'empty') return <Text style={styles.small}>{table.empty ?? 'Nothing in these days.'}</Text>;
  const { cells } = item;
  const style = item.kind === 'total' ? styles.strong : styles.text;
  const show = (i: number) => formatCell(cells[i], table.columns[i].kind, settings);
  // The last column is the main number; those between go on a second line with their names
  const last = cells.length - 1;
  const middle = table.columns.slice(1, last).flatMap((column, i) => (cells[i + 1] === null || cells[i + 1] === '' ? [] : [`${column.label}: ${show(i + 1)}`]));
  return (
    <View style={[styles.row, item.kind === 'total' && styles.totalRow]}>
      <View style={styles.line}>
        <Text style={[style, styles.name]}>{show(0)}</Text>
        <Text style={style}>{middle.length ? `${table.columns[last].label}: ` : ''}{show(last)}</Text>
      </View>
      {middle.length ? <Text style={styles.small}>{middle.join('  •  ')}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  list: { padding: space.md, width: '100%', maxWidth: 672, alignSelf: 'center' },
  header: { gap: space.md },
  titleBox: { marginTop: space.lg, marginBottom: space.sm, gap: 4 },
  title: { fontSize: 18, fontWeight: '700', color: colors.text },
  row: { paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: colors.border, gap: 4 },
  totalRow: { borderBottomWidth: 0, borderTopWidth: 2, borderTopColor: colors.text },
  line: { flexDirection: 'row', justifyContent: 'space-between', gap: 12 },
  name: { flexShrink: 1 },
  text: { fontSize: 15, color: colors.text },
  strong: { fontSize: 16, fontWeight: '700', color: colors.text },
  small: { fontSize: 13, color: colors.textMuted },
});
