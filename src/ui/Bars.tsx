import { StyleSheet, View } from 'react-native';
import { formatCell, type Table } from '@/services/reports';
import type { Settings } from '@/services/settings';
import { Text } from './Text';
import { colors, space, useAccent } from './theme';

const MOST = 14;

/** One bar for each of the first rows. The numbers stand next to the bars, and all rows follow in the list below. */
export function Bars({ table, at, settings }: { table: Table; at: number; settings: Settings }) {
  const accent = useAccent();
  const rows = table.rows.slice(0, MOST);
  const largest = Math.max(...rows.map((r) => Number(r[at])), 0);
  if (largest <= 0) return null;
  return (
    <View style={styles.box} accessibilityLabel={`Chart: ${table.title}`}>
      {rows.map((r, i) => (
        <View key={i} style={styles.row}>
          <Text style={styles.name} numberOfLines={1}>{r[0]}</Text>
          <View style={styles.track}><View style={[styles.bar, { backgroundColor: accent, width: `${Math.max((Number(r[at]) / largest) * 100, 0)}%` }]} /></View>
          <Text style={styles.value} numberOfLines={1}>{formatCell(r[at], table.columns[at].kind, settings)}</Text>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: 6, padding: space.sm, marginBottom: space.sm, backgroundColor: colors.surface, borderRadius: 12, borderWidth: 1, borderColor: colors.border },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  name: { width: '28%', fontSize: 12, color: colors.text },
  track: { flex: 1, height: 14 },
  bar: { height: 14, borderTopRightRadius: 4, borderBottomRightRadius: 4 },
  value: { width: '30%', fontSize: 12, textAlign: 'right', color: colors.text },
});
