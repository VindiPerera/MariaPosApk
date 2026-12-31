import { Pressable, StyleSheet, View } from 'react-native';
import { Text } from './Text';
import { colors, radius, shadow, space, tint, useAccent } from './theme';

export interface GridTable<Id> { id: Id; number: number; busy: boolean; detail: string; amount?: string }

export function TableGrid<Id extends string | number>({ tables, onOpen }: { tables: GridTable<Id>[]; onOpen: (table: GridTable<Id>) => void }) {
  const accent = useAccent();
  return (
    <View style={styles.grid}>
      {tables.map((t) => (
        <Pressable
          key={t.id} onPress={() => onOpen(t)} accessibilityRole="button"
          style={({ pressed }) => [styles.table, t.busy ? { borderColor: accent, borderWidth: 2, backgroundColor: tint(accent) } : null, pressed && { opacity: 0.6 }]}
        >
          <Text style={styles.number}>Table {t.number}</Text>
          <Text style={styles.detail}>{t.detail}</Text>
          {t.amount ? <Text style={[styles.detail, { color: accent }]}>{t.amount}</Text> : null}
        </Pressable>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  table: {
    flexGrow: 1, flexBasis: 100, minHeight: 90, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border,
    backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center', gap: 4, padding: space.sm, ...shadow,
  },
  number: { fontSize: 17, fontWeight: '700', color: colors.text },
  detail: { fontSize: 13, color: colors.textMuted },
});
