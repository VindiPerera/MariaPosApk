import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useCallback, useState } from 'react';
import { FlatList, Image, Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  chargeFor, FAVOURITE, findByBarcode, getPriceTiers, getTotals, listPopular, listSellable, listSellableVariants, pricesLeft, unitDiscount, type OrderType, type PriceTier, type Sellable, type StockFilter,
} from '@/services/cart';
import { listCategories } from '@/services/categories';
import { countHeld } from '@/services/heldOrders';
import { formatMoney } from '@/services/money';
import { formatQuantity } from '@/services/numbers';
import { imageUri } from '@/services/productImages';
import { findSaleId, getOpenBill } from '@/services/sales';
import { useReady, useUser } from '@/stores/app';
import { useCart } from '@/stores/cart';
import { BarcodeScanner } from '@/ui/BarcodeScanner';
import { CalculatorSheet } from '@/ui/CalculatorSheet';
import { confirm } from '@/ui/confirm';
import { Button, Choice, Field, Message, Row, Toggle, useAction } from '@/ui/components';
import { ORDER_TYPES } from '@/ui/orderTypes';
import { QuantitySheet } from '@/ui/QuantitySheet';
import { Sheet } from '@/ui/Sheet';
import { ShiftGate } from '@/ui/ShiftGate';
import { Text } from '@/ui/Text';
import { colors, radius, shadow, space, useAccent } from '@/ui/theme';
import { useLoad } from '@/ui/useLoad';

const STOCK: { value: StockFilter; label: string }[] = [{ value: 'all', label: 'All' }, { value: 'low', label: 'Low stock' }, { value: 'out', label: 'Out of stock' }];

export default function BillingScreen() {
  return <ShiftGate><Billing /></ShiftGate>;
}

function Billing() {
  const { db, settings } = useReady();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const user = useUser();
  const cart = useCart();
  const [search, setSearch] = useState('');
  const [categoryId, setCategoryId] = useState<number | null>(null);
  const [stock, setStock] = useState<StockFilter>('all');
  const [scanning, setScanning] = useState(false);
  const [variants, setVariants] = useState<{ name: string; items: Sellable[] } | null>(null);
  const [weighing, setWeighing] = useState<Sellable | null>(null);
  const [prices, setPrices] = useState<{ product: Sellable; tiers: PriceTier[] } | null>(null);
  const [calculating, setCalculating] = useState(false);
  const { error, run } = useAction({ everyTap: true });
  const loadProducts = useCallback(() => listSellable(db, { search, categoryId, stock }), [db, search, categoryId, stock]);
  const { data: popular } = useLoad(useCallback(() => listPopular(db), [db]), { live: true });
  const { data: held } = useLoad(useCallback(() => countHeld(db), [db]));
  const loadCategories = useCallback(() => listCategories(db), [db]);
  const { data: products, error: loadError } = useLoad(loadProducts, { live: true });
  const { data: categories } = useLoad(loadCategories, { live: true });

  const chips = (categories ?? []).map((c) => ({ value: String(c.id), label: c.name, favourite: c.name.trim().toUpperCase() === FAVOURITE }));
  const restaurant = settings.restaurant_mode === '1';
  const tables = restaurant && settings.table_management_enabled === '1';
  const columns = Math.max(2, Math.floor(width / 180));
  const totals = getTotals(
    cart.lines, settings, cart.billDiscount, chargeFor(settings, restaurant && !cart.bill ? cart.orderType : null, cart), { extras: cart.extras });

  const pick = async (product: Sellable) => {
    if (product.has_variants) setVariants({ name: product.name, items: await listSellableVariants(db, product.id) });
    else if (product.unit !== null) setWeighing(product);
    else {
      const wholesale = cart.wholesale && product.wholesale_price > 0;
      const tiers = wholesale || product.is_unlimited ? [] : pricesLeft(useCart.getState().lines, product.id, await getPriceTiers(db, product.id));
      if (tiers.length > 1) setPrices({ product, tiers });
      else await cart.add(product, 1);
    }
  };
  /** Opens a saved bill by its number, to add more products. */
  const openSaved = async (code: string) => {
    const id = await findSaleId(db, code);
    if (!id) return false;
    const bill = await getOpenBill(db, user, id);
    confirm(`Open bill ${bill.invoice_number}?`, `${bill.items.length} item(s), ${formatMoney(bill.total, settings)}. You can add more products to it.`, 'Open bill',
      () => void run(async () => { await cart.openBill(bill); setSearch(''); }));
    return true;
  };
  const scan = (code: string) => {
    setScanning(false);
    void run(async () => {
      const product = await findByBarcode(db, code);
      if (!product && await openSaved(code)) return;
      if (!product) throw new Error(`No product has the barcode ${code}.`);
      await pick(product);
    });
  };
  const changeType = (orderType: OrderType) => {
    if (orderType === 'dine_in' && tables) router.push('/tables');
    else if (cart.table) cart.reset(orderType); // the order stays on its table
    else cart.set({ orderType, waiveCharge: false, customCharge: null });
  };

  return (
    <View style={styles.flex}>
      <FlatList
        key={columns}
        data={products ?? []}
        numColumns={columns}
        keyExtractor={(item) => String(item.id)}
        renderItem={({ item }) => <ProductTile item={item} columns={columns} onPress={() => void run(() => pick(item))} />}
        keyboardShouldPersistTaps="handled"
        columnWrapperStyle={styles.gap}
        contentContainerStyle={styles.list}
        ListHeaderComponent={
          <View style={styles.header}>
            {cart.bill ? (
              <Row icon="receipt-outline" title={`Adding to bill ${cart.bill.invoice_number}`} subtitle={`Paid before: ${formatMoney(cart.bill.total, settings)}. Tap to see it.`} onPress={() => router.push('/billing/cart')} />
            ) : null}
            {restaurant && !cart.bill ? <Choice label="Order" value={cart.orderType} options={ORDER_TYPES} onChange={changeType} /> : null}
            {held ? <Row icon="pause-circle-outline" title={`Bills on hold: ${held}`} subtitle="Tap to go on with one" onPress={() => router.push('/billing/held')} /> : null}
            {cart.table ? <Row icon="restaurant-outline" title={`Table ${cart.table.number}`} subtitle="Tap to change the table" onPress={() => router.push('/tables')} /> : null}
            <Field
              label="Search name, barcode or bill number" value={search} onChangeText={setSearch} autoCorrect={false} returnKeyType="search"
              onSubmitEditing={() => void run(async () => { if (search.trim()) await openSaved(search); })}
            />
            <View style={styles.gap2}>
              <View style={styles.flex}><Button title="Scan barcode" icon="barcode-outline" variant="secondary" onPress={() => setScanning(true)} /></View>
              <View style={styles.flex}><Button title="Price check" icon="pricetag-outline" variant="secondary" onPress={() => router.push('/billing/prices')} /></View>
            </View>
            <Button title="Calculator" icon="calculator-outline" variant="secondary" onPress={() => setCalculating(true)} />
            {popular?.length && !search.trim() && !categoryId ? (
              <View style={styles.popular}>
                <Text style={styles.popularTitle}>Popular</Text>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={styles.gap2}>
                  {popular.map((p) => (
                    <Pressable
                      key={p.id} onPress={() => void run(() => pick(p))} accessibilityRole="button" accessibilityLabel={`Popular: ${p.name}`}
                      style={({ pressed }) => [styles.quick, pressed && { opacity: 0.6 }]}
                    >
                      <Text style={styles.name} numberOfLines={1}>{p.name}</Text>
                      <Text style={styles.stock}>{formatMoney(p.price, settings)}</Text>
                    </Pressable>
                  ))}
                </ScrollView>
              </View>
            ) : null}
            <Choice
              label="Category" value={String(categoryId ?? '')} onChange={(value) => setCategoryId(Number(value) || null)}
              options={[...chips.filter((c) => c.favourite), { value: '', label: 'All' }, ...chips.filter((c) => !c.favourite)]}
            />
            <Choice label="Stock" value={stock} options={STOCK} onChange={setStock} />
            <Toggle label="Wholesale prices for new items" value={cart.wholesale} onChange={(wholesale) => cart.set({ wholesale })} />
            <Message text={loadError} />
          </View>
        }
        ListEmptyComponent={products ? <Message kind="info" text="No products found." /> : undefined}
      />
      <View style={[styles.footer, { paddingBottom: insets.bottom + space.sm }]}>
        <Message text={error} />
        <Button
          title={cart.lines.length || cart.bill ? `${cart.lines.length} ${cart.bill ? 'new ' : ''}item(s)  •  ${formatMoney(totals.total, settings)}  •  View bill` : 'The bill is empty'}
          disabled={!cart.lines.length && !cart.bill} onPress={() => router.push('/billing/cart')}
        />
      </View>

      {scanning ? <BarcodeScanner onClose={() => setScanning(false)} onScan={scan} /> : null}
      {variants ? (
        <Sheet title={variants.name} onClose={() => setVariants(null)}>
          {variants.items.map((v) => (
            <Row
              key={v.id} title={v.name.replace(`${variants.name} - `, '')} subtitle={`${formatMoney(v.price, settings)}  •  ${stockText(v)}`}
              onPress={() => { setVariants(null); void run(() => pick(v)); }}
            />
          ))}
          {variants.items.length ? null : <Message kind="info" text="No variants are for sale." />}
        </Sheet>
      ) : null}
      {weighing ? (
        <QuantitySheet
          title={weighing.name} unit={weighing.unit}
          unitPrice={(() => {
            const price = cart.wholesale && weighing.wholesale_price > 0 ? weighing.wholesale_price : weighing.price;
            return price - unitDiscount(price, weighing.discount_type, weighing.discount_value);
          })()}
          onSave={(quantity) => cart.add(weighing, quantity)} onClose={() => setWeighing(null)}
        />
      ) : null}
      {calculating ? <CalculatorSheet onClose={() => setCalculating(false)} /> : null}
      {prices ? (
        <Sheet title={prices.product.name} onClose={() => setPrices(null)}>
          <Message kind="info" text="This product has more than one price. Which price?" />
          {prices.tiers.map((t) => (
            <Button
              key={t.price} variant="secondary" disabled={t.quantity <= 0} title={`${formatMoney(t.price, settings)}  (${t.quantity > 0 ? `${formatQuantity(t.quantity)} left` : 'none left'})`}
              onPress={() => { setPrices(null); void run(() => cart.add(prices.product, 1, undefined, t.price)); }}
            />
          ))}
        </Sheet>
      ) : null}
    </View>
  );
}

const stockText = (p: Sellable) =>
  p.is_unlimited ? 'Available' : p.stock > 0 ? `${formatQuantity(p.stock)} ${p.unit ?? ''} left` : 'Out of stock';

function ProductTile({ item, columns, onPress }: { item: Sellable; columns: number; onPress: () => void }) {
  const { settings } = useReady();
  const accent = useAccent();
  const uri = imageUri(item.image_path);
  return (
    <Pressable onPress={onPress} accessibilityRole="button" style={({ pressed }) => [styles.tile, { maxWidth: `${100 / columns - 1}%` }, pressed && { opacity: 0.6 }]}>
      {uri ? <Image source={{ uri }} style={styles.image} /> : (
        <View style={[styles.image, styles.noImage]}><Ionicons name="cube-outline" size={28} color={colors.textMuted} /></View>
      )}
      <Text style={styles.name} numberOfLines={2}>{item.name}</Text>
      <Text style={[styles.price, { color: accent }]}>{item.has_variants ? 'From ' : ''}{formatMoney(item.price, settings)}</Text>
      <Text style={[styles.stock, !item.has_variants && !item.is_unlimited && item.stock <= 0 && { color: colors.danger }]}>
        {item.has_variants ? 'Choose a variant' : stockText(item)}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  gap: { gap: space.sm },
  gap2: { flexDirection: 'row', gap: space.sm },
  popular: { gap: 6 },
  popularTitle: { fontSize: 14, fontWeight: '600', color: colors.textSecondary },
  quick: { maxWidth: 170, minHeight: 52, justifyContent: 'center', paddingHorizontal: 12, borderRadius: 10, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  list: { padding: space.md, gap: space.sm },
  header: { gap: space.md, marginBottom: space.sm },
  tile: { flex: 1, backgroundColor: colors.surface, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, padding: space.sm, gap: 4, ...shadow },
  image: { width: '100%', height: 90, borderRadius: 8 },
  noImage: { alignItems: 'center', justifyContent: 'center', backgroundColor: colors.background },
  name: { fontSize: 15, fontWeight: '600', color: colors.text },
  price: { fontSize: 15, fontWeight: '700' },
  stock: { fontSize: 12, color: colors.textMuted },
  footer: { padding: space.sm, gap: space.sm, borderTopWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
});
