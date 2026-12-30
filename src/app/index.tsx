import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import { needsBackup } from '@/services/backup';
import { can, ROLE_LABELS, type PermissionKey } from '@/services/permissions';
import type { SettingKey } from '@/services/settings';
import { useApp, useReady, useUser } from '@/stores/app';
import { describeSync, useSync } from '@/stores/sync';
import { Body, Button, Card, Row, Screen, type IconName } from '@/ui/components';
import { colors, space, useAccent } from '@/ui/theme';

interface Tile {
  title: string;
  icon: IconName;
  needs?: PermissionKey | 'admin';
  restaurant?: boolean;
  /** Also hidden while this option is off. */
  option?: SettingKey;
  /** Without a page yet: shown greyed out until its phase is built. */
  open?: () => void;
}

const TILES: Tile[] = [
  { title: 'Billing', icon: 'cart-outline', open: () => router.push('/billing') },
  { title: 'Tables', icon: 'restaurant-outline', restaurant: true, option: 'table_management_enabled', open: () => router.push('/tables') },
  { title: 'Kitchen tickets', icon: 'receipt-outline', restaurant: true, option: 'kot_enabled', open: () => router.push('/kots') },
  { title: 'Inventory', icon: 'cube-outline', needs: 'can_manage_inventory', open: () => router.push('/inventory') },
  { title: 'Wastage', icon: 'trash-outline', needs: 'can_manage_inventory', restaurant: true, open: () => router.push('/wastage') },
  { title: 'Sales history', icon: 'time-outline', open: () => router.push('/sales') },
  { title: 'Customers', icon: 'people-outline', needs: 'can_manage_customers', open: () => router.push('/customers') },
  { title: 'Credit', icon: 'card-outline', needs: 'can_access_credit', open: () => router.push('/credit') },
  { title: 'Suppliers', icon: 'business-outline', needs: 'can_manage_inventory', open: () => router.push('/suppliers') },
  { title: 'Stock receiving', icon: 'download-outline', needs: 'can_manage_inventory', open: () => router.push('/receiving') },
  { title: 'Reports', icon: 'bar-chart-outline', needs: 'can_view_reports', open: () => router.push('/reports') },
  { title: 'Expenses', icon: 'wallet-outline', needs: 'can_manage_expenses', open: () => router.push('/expenses') },
  { title: 'Bank & cash', icon: 'library-outline', needs: 'can_manage_bank', open: () => router.push('/bank') },
  { title: 'Shifts', icon: 'swap-horizontal-outline', open: () => router.push('/shifts') },
  { title: 'Till', icon: 'cash-outline', open: () => router.push('/till') },
  { title: 'Users', icon: 'person-add-outline', needs: 'can_manage_users', open: () => router.push('/users') },
  { title: 'Settings', icon: 'settings-outline', needs: 'admin', open: () => router.push('/settings') },
];

export default function HomeScreen() {
  const user = useUser();
  const { license, settings } = useReady();
  const signOut = useApp((s) => s.signOut);
  const accent = useAccent();
  const status = useSync((s) => s.status);
  const tiles = TILES.filter(({ needs, restaurant, option }) =>
    (!restaurant || settings.restaurant_mode === '1') && (!option || settings[option] === '1')
    && (!needs || (needs === 'admin' ? user.role === 'admin' : can(user, needs))));

  const confirmSignOut = () =>
    Alert.alert('Sign out?', undefined, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Sign out', style: 'destructive', onPress: signOut },
    ]);

  return (
    <Screen>
      <Card title={`Hello, ${user.username}`}>
        <Body>
          {ROLE_LABELS[user.role]}
          {license.kind === 'trial' ? `  •  Free trial: ${license.daysRemaining} day(s) left` : ''}
          {license.kind === 'license' && settings.cloud_auto_sync === '1' && status ? `\n${describeSync(status)}` : ''}
        </Body>
      </Card>
      {user.role === 'admin' && needsBackup(settings.last_backup_at) ? (
        <Row
          icon="save-outline" title="Make a backup" onPress={() => router.push('/settings/backup')}
          subtitle={settings.last_backup_at ? `The last one is from ${settings.last_backup_at.slice(0, 10)}` : 'If this phone is lost, a backup brings your data back'}
        />
      ) : null}
      <View style={styles.grid}>
        {tiles.map((tile) => (
          <Pressable
            key={tile.title}
            disabled={!tile.open}
            onPress={tile.open}
            accessibilityRole="button"
            accessibilityState={{ disabled: !tile.open }}
            style={({ pressed }) => [styles.tile, !tile.open && styles.off, pressed && { opacity: 0.6 }]}
          >
            <Ionicons name={tile.icon} size={30} color={tile.open ? accent : colors.textMuted} />
            <Text style={styles.tileText}>{tile.title}</Text>
            {tile.open ? null : <Text style={styles.soon}>Coming soon</Text>}
          </Pressable>
        ))}
      </View>
      <Button title="Change my password" variant="secondary" onPress={() => router.push('/password')} />
      <Button title="Sign out" variant="secondary" onPress={confirmSignOut} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  tile: {
    flexGrow: 1, flexBasis: 140, minHeight: 104, borderRadius: 12, borderWidth: 1, borderColor: colors.border,
    backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center', gap: 6, padding: space.sm,
  },
  off: { backgroundColor: colors.background },
  tileText: { fontSize: 15, fontWeight: '600', color: colors.text, textAlign: 'center' },
  soon: { fontSize: 12, color: colors.textMuted },
});
