import { StyleSheet, View } from 'react-native';
import { Text } from './Text';
import { colors } from './theme';

/** Something to read out or copy by hand, in large letters. */
export const BigText = ({ label, value }: { label: string; value: string }) => (
  <View>
    <Text style={styles.label}>{label}</Text>
    <Text style={styles.value} selectable>{value}</Text>
  </View>
);

const styles = StyleSheet.create({
  label: { fontSize: 14, fontWeight: '600', color: colors.textSecondary },
  value: { fontSize: 26, fontWeight: '700', color: colors.text },
});
