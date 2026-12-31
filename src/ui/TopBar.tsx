import { Ionicons } from '@expo/vector-icons';
import type { NativeStackHeaderProps } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { HeaderLogo } from './Logo';
import { colors, shade, space, TOP_BAR_HEIGHT, useAccent, useBackground } from './theme';

/** The bar at the top of every page, in the shop's own color. The first page has no back button and shows the full logo. */
export function TopBar({ options, back, navigation }: NativeStackHeaderProps) {
  const insets = useSafeAreaInsets();
  const accent = useAccent();
  // Seen behind the round corners
  const background = useBackground();
  return (
    <View style={{ backgroundColor: background }}>
      <View
        style={[styles.bar, {
          paddingTop: insets.top, paddingLeft: insets.left + 12, paddingRight: insets.right + 12,
          backgroundColor: accent, backgroundImage: `linear-gradient(120deg, ${accent} 30%, ${shade(accent)} 100%)`,
        }]}
      >
        <View style={styles.row}>
          {back ? (
            <Pressable onPress={navigation.goBack} accessibilityRole="button" accessibilityLabel="Back" hitSlop={8} style={({ pressed }) => [styles.round, pressed && styles.pressed]}>
              <Ionicons name="arrow-back" size={22} color={colors.onAccent} />
            </Pressable>
          ) : (
            <View style={styles.round}><Ionicons name="storefront-outline" size={20} color={colors.onAccent} /></View>
          )}
          <Text style={styles.title} numberOfLines={1} maxFontSizeMultiplier={1.3} accessibilityRole="header">{options.title}</Text>
          <HeaderLogo full={!back} />
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { borderBottomLeftRadius: 20, borderBottomRightRadius: 20, boxShadow: '0px 3px 10px rgba(0, 0, 0, 0.18)' },
  row: { height: TOP_BAR_HEIGHT, flexDirection: 'row', alignItems: 'center', gap: space.sm + 4 },
  round: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255, 255, 255, 0.18)' },
  pressed: { backgroundColor: 'rgba(255, 255, 255, 0.35)' },
  title: { flex: 1, fontSize: 20, fontWeight: '700', color: colors.onAccent },
});
