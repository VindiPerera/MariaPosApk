import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useCallback } from 'react';
import { Alert, Pressable, StyleSheet, View } from 'react-native';
import { getAlerts } from '@/services/alerts';
import { needsBackup } from '@/services/backup';
import { can, canOpen, isHidden, ROLE_LABELS, type Page, type PermissionKey } from '@/services/permissions';
import type { SettingKey } from '@/services/settings';
import { useApp, useReady, useUser } from '@/stores/app';
import { describeSync, useSync } from '@/stores/sync';
import { Button, Row, Screen, type IconName } from '@/ui/components';
import { Text } from '@/ui/Text';
import { colors, radius, shadow, space, tint, useAccent } from '@/ui/theme';
import { useLoad } from '@/ui/useLoad';

interface Tile {
  title: string;
  icon: IconName;
  needs?: PermissionKey | 'admin';
  restaurant?: boolean;
  page?: Page;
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
  { title: 'Returns', icon: 'return-down-back-outline', needs: 'can_process_returns', open: () => router.push('/sales/returns') },
  { title: 'Customers', icon: 'people-outline', needs: 'can_manage_customers', open: () => router.push('/customers') },
  { title: 'Credit', icon: 'card-outline', needs: 'can_access_credit', open: () => router.push('/credit') },
  { title: 'Suppliers', icon: 'business-outline', needs: 'can_manage_inventory', open: () => router.push('/suppliers') },
  { title: 'Stock receiving', icon: 'download-outline', needs: 'can_manage_inventory', open: () => router.push('/receiving') },
  { title: 'Store', icon: 'business-outline', needs: 'can_manage_inventory', open: () => router.push('/store') },
  { title: 'Reports', icon: 'bar-chart-outline', needs: 'can_view_reports', open: () => router.push('/reports') },
  { title: 'Expenses', icon: 'wallet-outline', needs: 'can_manage_expenses', open: () => router.push('/expenses') },
  { title: 'Bank & cash', icon: 'library-outline', needs: 'can_manage_bank', open: () => router.push('/bank') },
  { title: 'Shifts', icon: 'swap-horizontal-outline', open: () => router.push('/shifts') },
  { title: 'Till', page: 'till', icon: 'cash-outline', open: () => router.push('/till') },
  { title: 'Payroll', icon: 'people-circle-outline', needs: 'can_manage_payroll', open: () => router.push('/payroll') },
  { title: 'Users', icon: 'person-add-outline', needs: 'can_manage_users', open: () => router.push('/users') },
  { title: 'Settings', icon: 'settings-outline', needs: 'admin', open: () => router.push('/settings') },
];

export default function HomeScreen() {
  const user = useUser();
  const { db, license, settings } = useReady();
  const { data: alerts } = useLoad(useCallback(() => getAlerts(db, user), [db, user]), { live: true });
  const signOut = useApp((s) => s.signOut);
  const accent = useAccent();
  const { status, busy, syncNow } = useSync();
  const tiles = TILES.filter(({ needs, page, restaurant, option }) =>
    (!restaurant || settings.restaurant_mode === '1') && (!option || settings[option] === '1')
    && (!needs || (needs === 'admin' ? user.role === 'admin' : canOpen(user, needs))) && !(page && isHidden(user, page)));

  const confirmSignOut = () =>
    Alert.alert('Sign out?', undefined, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Sign out', style: 'destructive', onPress: signOut },
    ]);

  return (
    <Screen>
      <View style={[styles.hero, { backgroundColor: accent }]}>
        <View style={styles.avatar}><Ionicons name="person" size={24} color={colors.onAccent} /></View>
        <View style={styles.flex}>
          <Text style={styles.hello} accessibilityRole="header">{`Hello, ${user.username}`}</Text>
          <Text style={styles.role}>
            {ROLE_LABELS[user.role]}
            {license.kind === 'trial' ? `  •  Free trial: ${license.daysRemaining} day(s) left` : ''}
          </Text>
        </View>
      </View>
      {license.kind === 'license' ? (
        <Row
          icon={status && !status.ok ? 'cloud-offline-outline' : 'cloud-done-outline'} title={busy ? 'Syncing…' : 'Sync to cloud'} onPress={() => void syncNow()}
          subtitle={`${status ? describeSync(status) : 'Not synced yet'}${settings.sms_enabled === '1' ? `  •  ${settings.sms_credits_remaining} SMS left` : ''}`}
        />
      ) : null}
      {user.role === 'admin' && needsBackup(settings.last_backup_at) ? (
        <Row
          icon="save-outline" title="Make a backup" onPress={() => router.push('/settings/backup')}
          subtitle={settings.last_backup_at ? `The last one is from ${settings.last_backup_at.slice(0, 10)}` : 'If this phone is lost, a backup brings your data back'}
        />
      ) : null}
      {alerts?.lowStock ? (
        <Row icon="alert-circle-outline" title={`${alerts.lowStock} product(s) low on stock`} subtitle="Tap to see what to buy" onPress={() => router.push(can(user, 'can_view_reports') ? '/reports/reorder' : '/inventory')} />
      ) : null}
      {alerts?.cheques ? (
        <Row icon="document-text-outline" title={`${alerts.cheques} cheque(s) due`} subtitle="Due by tomorrow, or late" onPress={() => router.push('/bank/cheques')} />
      ) : null}
      <View style={styles.grid}>
        {tiles.map((tile) => (
          <Pressable
            key={tile.title}
            disabled={!tile.open}
            onPress={tile.open}
            accessibilityRole="button"
            accessibilityState={{ disabled: !tile.open }}
            style={({ pressed }) => [styles.tile, !tile.open && styles.off, pressed && styles.pressed]}
          >
            <View style={[styles.icon, { backgroundColor: tint(tile.open ? accent : colors.textMuted) }]}>
              <Ionicons name={tile.icon} size={26} color={tile.open ? accent : colors.textMuted} />
            </View>
            <Text style={styles.tileText}>{tile.title}</Text>
            {tile.open ? null : <Text style={styles.soon}>Coming soon</Text>}
          </Pressable>
        ))}
      </View>
      <Button title="Change my password" icon="key-outline" variant="secondary" onPress={() => router.push('/password')} />
      <Button title="Sign out" icon="log-out-outline" variant="secondary" onPress={confirmSignOut} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  hero: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.md, borderRadius: radius.lg, ...shadow },
  avatar: { width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255, 255, 255, 0.2)' },
  hello: { fontSize: 20, fontWeight: '700', color: colors.onAccent },
  role: { fontSize: 14, color: colors.onAccent, opacity: 0.9 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  // Three in a row on a phone
  tile: {
    flexGrow: 1, flexBasis: '30%', maxWidth: 210, minHeight: 108, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border,
    backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center', gap: space.sm, paddingVertical: 12, paddingHorizontal: 4, ...shadow,
  },
  icon: { width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center' },
  pressed: { opacity: 0.7, transform: [{ scale: 0.97 }] },
  off: { backgroundColor: colors.background },
  tileText: { fontSize: 13, fontWeight: '600', color: colors.text, textAlign: 'center' },
  soon: { fontSize: 12, color: colors.textMuted },
});
