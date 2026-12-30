import { useState } from 'react';
import { View } from 'react-native';
import { formatMoney } from '@/services/money';
import { parseNumber } from '@/services/numbers';
import { SETTLE_METHODS, toMoney, type SettleMethod, type SettlePart } from '@/services/settlement';
import { useReady } from '@/stores/app';
import { Body, Button, Field } from './components';
import { space } from './theme';

const EMPTY: Record<SettleMethod, string> = { cash: '', card: '', bank_transfer: '', cheque: '' };

/** Fills in the whole debt or half of it. */
export function HalfOrFull({ owed, onChange }: { owed: number; onChange: (amount: string) => void }) {
  return (
    <View style={{ flexDirection: 'row', gap: space.sm }}>
      <View style={{ flex: 1 }}><Button title="Half" variant="secondary" onPress={() => onChange(toMoney(owed / 2).toFixed(2))} /></View>
      <View style={{ flex: 1 }}><Button title="Full amount" variant="secondary" onPress={() => onChange(toMoney(owed).toFixed(2))} /></View>
    </View>
  );
}

/** One amount for each way to pay. */
export function useSplit() {
  const { settings } = useReady();
  const [split, setSplit] = useState(EMPTY);
  const amountOf = (m: SettleMethod) => parseNumber(split[m], SETTLE_METHODS.find((x) => x.value === m)!.label, 999_999_999);
  const total = SETTLE_METHODS.reduce((sum, { value }) => { try { return sum + amountOf(value); } catch { return sum; } }, 0);
  return {
    clear: () => setSplit(EMPTY),
    parts: (): SettlePart[] => SETTLE_METHODS.map(({ value }) => ({ method: value, amount: amountOf(value) })),
    usesCheque: !!split.cheque.trim(),
    usesCash: !!split.cash.trim(),
    fields: (
      <>
        {SETTLE_METHODS.map(({ value, label }) => (
          <Field key={value} label={`${label} amount`} value={split[value]} onChangeText={(text) => setSplit({ ...split, [value]: text })} keyboardType="decimal-pad" />
        ))}
        <Body>Together: {formatMoney(total, settings)}</Body>
      </>
    ),
  };
}
