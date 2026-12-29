import type { ReactElement, ReactNode } from 'react';
import { FlatList, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Message } from './components';
import { space } from './theme';

/** A long list with a header. Loads more rows when the end is reached. */
export function ListPage<T>({ data, error, header, empty, keyOf, render, limit, onMore }: {
  data: T[] | null; error: string; header: ReactNode; empty: string; keyOf: (item: T) => string | number;
  render: (item: T) => ReactElement; limit?: number; onMore?: () => void;
}) {
  const insets = useSafeAreaInsets();
  return (
    <FlatList
      data={data ?? []}
      keyExtractor={(item) => String(keyOf(item))}
      renderItem={({ item }) => render(item)}
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={[styles.list, { paddingBottom: insets.bottom + space.lg }]}
      onEndReached={() => { if (limit && data && data.length >= limit) onMore?.(); }}
      ListHeaderComponent={<View style={styles.header}>{header}<Message text={error} /></View>}
      ListEmptyComponent={data ? <Message kind="info" text={empty} /> : undefined}
    />
  );
}

const styles = StyleSheet.create({
  list: { padding: space.md, gap: space.sm, width: '100%', maxWidth: 672, alignSelf: 'center' },
  header: { gap: space.md, marginBottom: space.sm },
});
