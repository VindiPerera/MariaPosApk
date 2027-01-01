import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { formatMoney } from '@/services/money';
import { formatQuantity, parseNumber } from '@/services/numbers';
import { quantityForPrice, weightTiles } from '@/services/weights';
import { usesScale } from '@/services/scale';
import { useReady } from '@/stores/app';
import { freshWeight, useScale } from '@/stores/scale';
import { Body, Button, Field, Message, useAction } from './components';
import { Sheet } from './Sheet';
import { Text } from './Text';
import { colors, space, useAccent } from './theme';

/** While someone is still typing, a half-written number counts as 0. */
const soFar = (text: string) => { try { return parseNumber(text, ''); } catch { return 0; } };

export function QuantitySheet({ title, unit, unitPrice = 0, initial = '', onSave, onClose }: {
  title: string;
  unit: string | null;
  /** What one unit costs the customer. With it, an amount of money can be typed instead of the quantity. */
  unitPrice?: number;
  initial?: string;
  onSave: (quantity: number) => Promise<void>;
  onClose: () => void;
}) {
  const { settings } = useReady();
  const accent = useAccent();
  const byPrice = unit !== null && unitPrice > 0;
  const priceOf = (quantity: number) => (quantity > 0 ? String(Number((quantity * unitPrice).toFixed(2))) : '');
  const scaled = useScale((s) => s.running && s.connected > 0) && usesScale(unit);
  const [first] = useState(() => initial || (usesScale(unit) && freshWeight() ? String(freshWeight()) : ''));
  const [text, setText] = useState(first);
  const [price, setPrice] = useState(priceOf(soFar(first)));
  const { busy, error, run } = useAction();
  const quantity = soFar(text);
  const changeQuantity = (value: string) => { setText(value); setPrice(priceOf(soFar(value))); };
  const changePrice = (value: string) => {
    setPrice(value);
    const bought = quantityForPrice(soFar(value), unitPrice);
    setText(bought > 0 ? String(bought) : '');
  };
  const weigh = useRef(changeQuantity);
  useEffect(() => { weigh.current = changeQuantity; });
  // Only a new weight is filled in, so a typed quantity stays while nothing moves on the scale
  useEffect(() => (usesScale(unit) ? useScale.subscribe((now, before) => {
    if (now.weight !== null && now.weight !== before.weight) weigh.current(String(now.weight));
  }) : undefined), [unit]);
  const save = () => run(async () => {
    if (byPrice && !(quantity > 0) && soFar(price) > 0) throw new Error('This price is too small for this item.');
    await onSave(parseNumber(text, 'Quantity'));
    onClose();
  });
  return (
    <Sheet title={title} onClose={onClose}>
      {byPrice ? <Body>{formatMoney(unitPrice, settings)} / {unit}</Body> : null}
      {scaled ? <Message kind="info" text="Reading from the scale." /> : null}
      <Field
        label={unit ? `Quantity (${unit})` : 'Quantity'} required value={text} onChangeText={changeQuantity} autoFocus selectTextOnFocus
        keyboardType={unit === null ? 'number-pad' : 'decimal-pad'} onSubmitEditing={save}
      />
      {byPrice ? (
        <Field label={`Or type the price (${settings.currency_symbol})`} value={price} onChangeText={changePrice} selectTextOnFocus keyboardType="decimal-pad" onSubmitEditing={save} />
      ) : null}
      <View style={styles.tiles}>
        {weightTiles(unit).map((tile) => {
          const on = Math.abs(quantity - tile.quantity) < 0.0005;
          return (
            <Pressable
              key={tile.label} onPress={() => changeQuantity(String(tile.quantity))} accessibilityRole="button" accessibilityLabel={tile.label} accessibilityState={{ selected: on }}
              style={({ pressed }) => [styles.tile, on && { backgroundColor: accent, borderColor: accent }, pressed && { opacity: 0.6 }]}
            >
              <Text style={[styles.label, on && { color: '#fff' }]}>{tile.label}</Text>
            </Pressable>
          );
        })}
      </View>
      {byPrice && quantity > 0 ? <Body>{formatQuantity(quantity)} {unit} = {formatMoney(quantity * unitPrice, settings)}</Body> : null}
      <Message text={error} />
      <Button title="OK" onPress={save} busy={busy} />
    </Sheet>
  );
}

const styles = StyleSheet.create({
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  tile: {
    flexGrow: 1, flexBasis: '22%', minHeight: 48, alignItems: 'center', justifyContent: 'center', borderRadius: 10, borderWidth: 1.5,
    borderColor: colors.inputBorder, backgroundColor: colors.surface,
  },
  label: { fontSize: 15, fontWeight: '600', color: colors.text },
});
