import { StyleSheet, View } from 'react-native';
import { formatMoney } from '@/services/money';
import { useReady } from '@/stores/app';
import { Text } from './Text';
import { colors } from './theme';

export function AmountRow({ label, amount, strong }: { label: string; amount: number; strong?: boolean }) {
  const { settings } = useReady();
  const style = strong ? styles.strong : styles.text;
  return (
    <View style={styles.row}>
      <Text style={[style, styles.label]}>{label}</Text>
      <Text style={style}>{formatMoney(amount, settings)}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', justifyContent: 'space-between', gap: 12 },
  label: { flexShrink: 1 },
  text: { fontSize: 15, color: colors.textSecondary },
  strong: { fontSize: 16, fontWeight: '700', color: colors.text },
});
