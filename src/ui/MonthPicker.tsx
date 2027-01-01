import { StyleSheet, View } from 'react-native';
import { moveMonth } from '@/services/payroll';
import { Button } from './components';
import { Text } from './Text';
import { colors } from './theme';

/** A month as YYYY-MM, with buttons for the one before and after. */
export function MonthPicker({ month, onChange }: { month: string; onChange: (month: string) => void }) {
  return (
    <View style={styles.row}>
      <Button title="Before" variant="secondary" onPress={() => onChange(moveMonth(month, -1))} />
      <Text style={styles.month}>{month}</Text>
      <Button title="Next" variant="secondary" onPress={() => onChange(moveMonth(month, 1))} />
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  month: { fontSize: 20, fontWeight: '700', color: colors.text },
});
