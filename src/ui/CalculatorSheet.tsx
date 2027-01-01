import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { evaluate, pressKey } from '@/services/calculator';
import { nextCustomName } from '@/services/customItems';
import { formatMoney } from '@/services/money';
import { useReady } from '@/stores/app';
import { useCart } from '@/stores/cart';
import { Button, Field, Message, useAction } from './components';
import { Sheet } from './Sheet';
import { Text } from './Text';
import { colors, space, useAccent } from './theme';

const KEYS = [['C', '⌫', '%', '÷'], ['7', '8', '9', '×'], ['4', '5', '6', '−'], ['1', '2', '3', '+'], ['0', '00', '.', '=']];
const NAMES: Record<string, string> = { C: 'Clear', '⌫': 'Delete', '÷': 'Divide', '×': 'Times', '−': 'Minus', '+': 'Plus', '%': 'Percent', '=': 'Equals', '.': 'Point' };

/** A calculator that adds its result to the bill as an item of its own. It stays open for the next amount. */
export function CalculatorSheet({ onClose }: { onClose: () => void }) {
  const { settings } = useReady();
  const accent = useAccent();
  const lines = useCart((s) => s.lines);
  const [state, setState] = useState({ display: '0', fresh: true });
  const [name, setName] = useState('');
  const [added, setAdded] = useState('');
  const { busy, error, run } = useAction();
  const add = () => run(async () => {
    const amount = Math.round(((evaluate(state.display) ?? 0) + Number.EPSILON) * 100) / 100;
    if (!(amount > 0)) throw new Error('Enter an amount above 0.');
    const label = name.trim() || nextCustomName(useCart.getState().lines);
    await useCart.getState().addAmount(label, amount);
    setAdded(`Added: ${label}  ${formatMoney(amount, settings)}`);
    setState({ display: '0', fresh: true });
    setName('');
  });
  return (
    <Sheet title="Calculator" onClose={onClose} closeTitle="Close">
      <Text style={styles.display} numberOfLines={1} adjustsFontSizeToFit accessibilityLabel={`Amount ${state.display}`}>{state.display}</Text>
      <View style={styles.keys}>
        {KEYS.map((row) => (
          <View key={row[0]} style={styles.row}>
            {row.map((key) => (
              <Pressable
                key={key} onPress={() => { setAdded(''); setState((s) => pressKey(s.display, key, s.fresh)); }} accessibilityRole="button" accessibilityLabel={NAMES[key] ?? key}
                style={({ pressed }) => [styles.key, key === '=' && { backgroundColor: accent, borderColor: accent }, pressed && { opacity: 0.6 }]}
              >
                <Text style={[styles.keyText, key === '=' && { color: '#fff' }]}>{key}</Text>
              </Pressable>
            ))}
          </View>
        ))}
      </View>
      <Field label="Item name" placeholder={nextCustomName(lines)} value={name} onChangeText={setName} />
      <Message text={error} />
      <Message kind="info" text={added} />
      <Button title="Add to bill" icon="add-outline" onPress={add} busy={busy} />
    </Sheet>
  );
}

const styles = StyleSheet.create({
  display: { fontSize: 34, fontWeight: '700', textAlign: 'right', color: colors.text, padding: space.sm, borderWidth: 1.5, borderRadius: 10, borderColor: colors.inputBorder },
  keys: { gap: space.sm },
  row: { flexDirection: 'row', gap: space.sm },
  key: { flex: 1, minHeight: 54, alignItems: 'center', justifyContent: 'center', borderRadius: 10, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.background },
  keyText: { fontSize: 22, fontWeight: '600', color: colors.text },
});
