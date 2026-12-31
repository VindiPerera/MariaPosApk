import { Ionicons } from '@expo/vector-icons';
import { router, type Href } from 'expo-router';
import { useCallback, useState } from 'react';
import { FlatList, Image, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { formatMoney } from '@/services/money';
import { formatQuantity } from '@/services/numbers';
import { imageUri } from '@/services/productImages';
import { listProducts, type ProductFilter, type ProductListItem } from '@/services/products';
import { useReady } from '@/stores/app';
import { BarcodeScanner } from '@/ui/BarcodeScanner';
import { Button, Choice, Field, Message, type IconName } from '@/ui/components';
import { Text } from '@/ui/Text';
import { colors, radius, shadow, space, tint, useAccent } from '@/ui/theme';
import { useLoad } from '@/ui/useLoad';

const PAGE = 50;
const FILTERS = [{ value: 'all', label: 'All' }, { value: 'low', label: 'Low stock' }] as const;

const LINKS: { icon: IconName; title: string; href: Href }[] = [
  { icon: 'calendar-outline', title: 'Expiring soon', href: '/inventory/expiring' },
  { icon: 'pricetags-outline', title: 'Categories', href: '/inventory/categories' },
  { icon: 'calculator-outline', title: 'Taxes', href: '/inventory/taxes' },
  { icon: 'document-outline', title: 'Import from CSV', href: '/inventory/import' },
];

export default function InventoryScreen() {
  const { db } = useReady();
  const insets = useSafeAreaInsets();
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<ProductFilter>('all');
  const [limit, setLimit] = useState(PAGE);
  const [scanning, setScanning] = useState(false);
  const load = useCallback(() => listProducts(db, { search, filter, limit }), [db, search, filter, limit]);
  const { data, error } = useLoad(load, { live: true });

  const find = (text: string) => { setSearch(text); setLimit(PAGE); };

  return (
    <>
      <FlatList
        data={data ?? []}
        keyExtractor={(item) => String(item.id)}
        renderItem={({ item }) => <ProductRow item={item} />}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[styles.list, { paddingBottom: insets.bottom + space.lg }]}
        onEndReached={() => { if (data && data.length >= limit) setLimit(limit + PAGE); }}
        ListHeaderComponent={
          <View style={styles.header}>
            <Links />
            <Button title="Add product" onPress={() => router.push('/inventory/new')} />
            <Field label="Search name or barcode" value={search} onChangeText={find} autoCorrect={false} />
            <Button title="Scan barcode" variant="secondary" onPress={() => setScanning(true)} />
            <Choice label="Show" value={filter} options={FILTERS} onChange={(value) => { setFilter(value); setLimit(PAGE); }} />
            <Message text={error} />
          </View>
        }
        ListEmptyComponent={data ? <Message kind="info" text={search || filter === 'low' ? 'Nothing found.' : 'No products yet.'} /> : undefined}
      />
      {scanning ? (
        <BarcodeScanner onClose={() => setScanning(false)} onScan={(code) => { setScanning(false); find(code); }} />
      ) : null}
    </>
  );
}

/** The other inventory pages, side by side above the list. */
function Links() {
  const accent = useAccent();
  return (
    <View style={styles.links}>
      {LINKS.map(({ icon, title, href }) => (
        <Pressable
          key={title}
          onPress={() => router.push(href)}
          accessibilityRole="button"
          style={({ pressed }) => [styles.link, pressed && styles.pressed]}
        >
          <View style={[styles.linkIcon, { backgroundColor: tint(accent) }]}><Ionicons name={icon} size={22} color={accent} /></View>
          <Text style={styles.linkText} maxFontSizeMultiplier={1.2}>{title}</Text>
        </Pressable>
      ))}
    </View>
  );
}

function ProductRow({ item }: { item: ProductListItem }) {
  const { settings } = useReady();
  const uri = imageUri(item.image_path);
  const price = item.max_price > item.price
    ? `${formatMoney(item.price, settings)} to ${formatMoney(item.max_price, settings)}` : formatMoney(item.price, settings);
  const stock = item.is_unlimited ? 'Unlimited' : `${formatQuantity(item.stock)}${item.unit ? ` ${item.unit}` : ''} in stock`;
  return (
    <Pressable
      onPress={() => router.push(`/inventory/${item.id}`)}
      accessibilityRole="button"
      style={({ pressed }) => [styles.row, pressed && { opacity: 0.6 }]}
    >
      {uri ? <Image source={{ uri }} style={styles.image} /> : (
        <View style={[styles.image, styles.noImage]}><Ionicons name="cube-outline" size={24} color={colors.textMuted} /></View>
      )}
      <View style={styles.text}>
        <Text style={styles.name}>{item.name}</Text>
        <Text style={styles.detail}>{[item.category, item.variants ? `${item.variants} variants` : ''].filter(Boolean).join('  •  ')}</Text>
        <Text style={styles.price}>{price}</Text>
        <Text style={[styles.detail, item.low ? styles.low : null]}>{stock}{item.low ? ' (low)' : ''}</Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  list: { padding: space.md, gap: space.sm, width: '100%', maxWidth: 672, alignSelf: 'center' },
  header: { gap: space.md, marginVertical: space.sm },
  links: { flexDirection: 'row', gap: space.sm },
  link: {
    flex: 1, alignItems: 'center', gap: 6, paddingVertical: 12, paddingHorizontal: 2, borderRadius: radius.lg, borderWidth: 1,
    borderColor: colors.border, backgroundColor: colors.surface, ...shadow,
  },
  linkIcon: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  linkText: { fontSize: 12, lineHeight: 16, fontWeight: '600', color: colors.text, textAlign: 'center' },
  pressed: { opacity: 0.7, transform: [{ scale: 0.97 }] },
  row: {
    flexDirection: 'row', gap: space.md, padding: 12, alignItems: 'center', borderRadius: 12, borderWidth: 1,
    borderColor: colors.border, backgroundColor: colors.surface,
  },
  image: { width: 64, height: 64, borderRadius: 8 },
  noImage: { alignItems: 'center', justifyContent: 'center', backgroundColor: colors.background },
  text: { flex: 1, gap: 2 },
  name: { fontSize: 16, fontWeight: '600', color: colors.text },
  price: { fontSize: 15, color: colors.text },
  detail: { fontSize: 13, color: colors.textMuted },
  low: { color: colors.danger, fontWeight: '600' },
});
