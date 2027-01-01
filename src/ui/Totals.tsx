import { StyleSheet, View } from 'react-native';
import type { Totals as Amounts } from '@/services/cart';
import { formatMoney } from '@/services/money';
import { useReady } from '@/stores/app';
import { Text } from './Text';
import { colors } from './theme';

export function Totals({ totals, chargeLabel }: { totals: Amounts; chargeLabel: string }) {
  const { settings } = useReady();
  const line = (label: string, value: number, big = false) => (
    <View style={styles.line}>
      <Text style={big ? styles.big : styles.text}>{label}</Text>
      <Text style={big ? styles.big : styles.text}>{formatMoney(value, settings)}</Text>
    </View>
  );
  return (
    <View style={styles.box}>
      {line('Subtotal', totals.subtotal)}
      {totals.tax > 0 ? line('Tax', totals.tax) : null}
      {totals.billDiscount > 0 ? line('Bill discount', -totals.billDiscount) : null}
      {totals.promo > 0 ? line('Promo code', -totals.promo) : null}
      {totals.points > 0 ? line('Points', -totals.points) : null}
      {totals.charge > 0 ? line(chargeLabel, totals.charge) : null}
      {totals.extras > 0 ? line('Table Bill and Counter Bill', totals.extras) : null}
      {line('Total', totals.total, true)}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: 6 },
  line: { flexDirection: 'row', justifyContent: 'space-between' },
  text: { fontSize: 15, color: colors.textSecondary },
  big: { fontSize: 20, fontWeight: '700', color: colors.text },
});
