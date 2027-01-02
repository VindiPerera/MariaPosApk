import { Stack, type ErrorBoundaryProps } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { AppState, StyleSheet, View } from 'react-native';
import { can, canOpen, isHidden } from '@/services/permissions';
import { useApp } from '@/stores/app';
import { Body, Button, Card, Screen } from '@/ui/components';
import { Background } from '@/ui/Background';
import { colors, useAccent, useBackground } from '@/ui/theme';
import { useAutoSignOut } from '@/ui/useAutoSignOut';

SplashScreen.preventAutoHideAsync();

/** Shown instead of closing the app when a screen has a fault. Saved data is not affected. */
export function ErrorBoundary({ error, retry }: ErrorBoundaryProps) {
  useEffect(() => { SplashScreen.hide(); }, []);
  return (
    <Screen centered>
      <Card title="Something went wrong">
        <Body>Everything already saved is safe. If this happens again, send this text to your MariaPoS provider:</Body>
        <Body>{error.message}</Body>
        <Button title="Try again" onPress={() => void retry()} />
      </Card>
    </Screen>
  );
}

export default function RootLayout() {
  const { phase, user, start, reload } = useApp();
  const accent = useAccent();
  const background = useBackground();
  const touched = useAutoSignOut();

  useEffect(() => { void start(); }, [start]);
  useEffect(() => { if (phase.status !== 'loading') SplashScreen.hide(); }, [phase.status]);
  // The license can run out while the app stays open in the background
  useEffect(() => {
    const listener = AppState.addEventListener('change', (state) => {
      if (state === 'active') void reload().catch(() => undefined);
    });
    return () => listener.remove();
  }, [reload]);

  if (phase.status === 'loading') return null;
  if (phase.status === 'error') {
    return (
      <Screen centered>
        <Card title="MariaPoS could not start">
          <Body>{phase.message}</Body>
          <Button title="Try again" onPress={() => void start()} />
        </Card>
      </Screen>
    );
  }

  const licensed = phase.license.valid;
  const waiter = !licensed && !!phase.waiter;
  const signedIn = licensed && !!user;
  const isAdmin = signedIn && user.role === 'admin';
  // Without this the router picks a first page itself, by its own sorting and not by the order below
  const first = { name: waiter ? 'waiter/index' : !licensed ? 'license' : phase.needsSetup ? 'setup' : !user ? 'login' : 'index' };
  return (
    <View style={styles.flex} onStartShouldSetResponderCapture={() => { touched(); return false; }}>
      <Background />
      <StatusBar style={signedIn || waiter ? 'light' : 'dark'} />
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: accent },
          headerTintColor: colors.onAccent,
          contentStyle: { backgroundColor: background },
        }}
      >
        <Stack.Protected redirectTo={first} guard={waiter}>
          <Stack.Screen name="waiter/index" options={{ title: 'Tables' }} />
          <Stack.Screen name="waiter/[id]" options={{ title: 'Order' }} />
        </Stack.Protected>
        <Stack.Protected redirectTo={first} guard={!licensed && !waiter}>
          <Stack.Screen name="license" options={{ headerShown: false }} />
          <Stack.Screen name="connect" options={{ title: 'Waiter phone' }} />
        </Stack.Protected>
        <Stack.Protected redirectTo={first} guard={licensed && phase.needsSetup}>
          <Stack.Screen name="setup" options={{ headerShown: false }} />
          <Stack.Screen name="restore" options={{ title: 'Restore a backup' }} />
        </Stack.Protected>
        <Stack.Protected redirectTo={first} guard={licensed && !phase.needsSetup && !user}>
          <Stack.Screen name="login" options={{ headerShown: false }} />
          <Stack.Screen name="forgot" options={{ title: 'Forgot password' }} />
        </Stack.Protected>
        <Stack.Protected redirectTo={first} guard={signedIn}>
          <Stack.Screen name="index" options={{ title: phase.settings.bill_name || 'MariaPoS' }} />
          <Stack.Screen name="password" options={{ title: 'Change password' }} />
          <Stack.Screen name="billing/index" options={{ title: 'Billing' }} />
          <Stack.Screen name="billing/prices" options={{ title: 'Price check' }} />
          <Stack.Screen name="billing/held" options={{ title: 'Bills on hold' }} />
          <Stack.Screen name="billing/cart" options={{ title: 'Bill' }} />
          <Stack.Screen name="billing/pay" options={{ title: 'Payment' }} />
          <Stack.Screen name="billing/bill/[id]" options={{ title: 'Bill' }} />
          <Stack.Screen name="tables/index" options={{ title: 'Tables' }} />
          <Stack.Screen name="kots/index" options={{ title: 'Kitchen tickets' }} />
          <Stack.Screen name="sales/index" options={{ title: 'Sales history' }} />
          <Stack.Screen name="shifts/index" options={{ title: 'Shifts' }} />
          <Stack.Screen name="shifts/[id]" options={{ title: 'Shift report' }} />
        </Stack.Protected>
        <Stack.Protected redirectTo={first} guard={signedIn && !isHidden(user, 'till')}>
          <Stack.Screen name="till/index" options={{ title: 'Till' }} />
        </Stack.Protected>
        <Stack.Protected redirectTo={first} guard={signedIn && can(user, 'can_process_returns')}>
          <Stack.Screen name="sales/other/[id]" options={{ title: 'Bill from another device' }} />
          <Stack.Screen name="sales/returns" options={{ title: 'Returns' }} />
          <Stack.Screen name="sales/return/[id]" options={{ title: 'Return items' }} />
        </Stack.Protected>
        <Stack.Protected redirectTo={first} guard={signedIn && canOpen(user, 'can_manage_expenses')}>
          <Stack.Screen name="expenses/index" options={{ title: 'Expenses' }} />
          <Stack.Screen name="expenses/[id]" options={{ title: 'Expense' }} />
          <Stack.Screen name="expenses/plans" options={{ title: 'Repeating expenses' }} />
          <Stack.Screen name="expenses/categories" options={{ title: 'Expense categories' }} />
        </Stack.Protected>
        <Stack.Protected redirectTo={first} guard={signedIn && canOpen(user, 'can_manage_bank')}>
          <Stack.Screen name="bank/index" options={{ title: 'Bank & cash' }} />
          <Stack.Screen name="bank/[id]" options={{ title: 'Account' }} />
          <Stack.Screen name="bank/account/[id]" options={{ title: 'Account' }} />
          <Stack.Screen name="bank/entry/[id]" options={{ title: 'Entry' }} />
          <Stack.Screen name="bank/move" options={{ title: 'Move money' }} />
          <Stack.Screen name="bank/cheques/index" options={{ title: 'Cheques' }} />
          <Stack.Screen name="bank/cheques/[id]" options={{ title: 'Cheque' }} />
          <Stack.Screen name="bank/cheques/edit" options={{ title: 'Cheque details' }} />
        </Stack.Protected>
        <Stack.Protected redirectTo={first} guard={signedIn && can(user, 'can_view_reports')}>
          <Stack.Screen name="reports/index" options={{ title: 'Reports' }} />
          <Stack.Screen name="reports/[key]" options={{ title: 'Report' }} />
        </Stack.Protected>
        <Stack.Protected redirectTo={first} guard={signedIn && canOpen(user, 'can_manage_users')}>
          <Stack.Screen name="users/index" options={{ title: 'Users' }} />
          <Stack.Screen name="users/[id]" options={{ title: 'User' }} />
        </Stack.Protected>
        <Stack.Protected redirectTo={first} guard={signedIn && canOpen(user, 'can_manage_customers')}>
          <Stack.Screen name="customers/index" options={{ title: 'Customers' }} />
          <Stack.Screen name="customers/[id]" options={{ title: 'Customer' }} />
        </Stack.Protected>
        <Stack.Protected redirectTo={first} guard={signedIn && can(user, 'can_access_credit')}>
          <Stack.Screen name="credit/index" options={{ title: 'Credit' }} />
          <Stack.Screen name="credit/[id]" options={{ title: 'Credit' }} />
        </Stack.Protected>
        <Stack.Protected redirectTo={first} guard={signedIn && can(user, 'can_manage_inventory')}>
          <Stack.Screen name="suppliers/index" options={{ title: 'Suppliers' }} />
          <Stack.Screen name="suppliers/[id]" options={{ title: 'Supplier' }} />
          <Stack.Screen name="suppliers/edit/[id]" options={{ title: 'Supplier' }} />
          <Stack.Screen name="receiving/index" options={{ title: 'Stock receiving' }} />
          <Stack.Screen name="receiving/new" options={{ title: 'Receive stock' }} />
          <Stack.Screen name="receiving/[id]" options={{ title: 'Delivery' }} />
          <Stack.Screen name="inventory/suppliers/[id]" options={{ title: 'Product suppliers' }} />
          <Stack.Screen name="inventory/index" options={{ title: 'Inventory' }} />
          <Stack.Screen name="inventory/[id]" options={{ title: 'Product' }} />
          <Stack.Screen name="inventory/stock/[id]" options={{ title: 'Adjust stock' }} />
          <Stack.Screen name="inventory/expiring" options={{ title: 'Expiring soon' }} />
          <Stack.Screen name="inventory/categories" options={{ title: 'Categories' }} />
          <Stack.Screen name="inventory/taxes" options={{ title: 'Taxes' }} />
          <Stack.Screen name="inventory/labels/[id]" options={{ title: 'Barcode labels' }} />
          <Stack.Screen name="inventory/import" options={{ title: 'Import products' }} />
          <Stack.Screen name="store/index" options={{ title: 'Store' }} />
          <Stack.Screen name="store/product/[id]" options={{ title: 'Store product' }} />
          <Stack.Screen name="store/transfer" options={{ title: 'Transfer to shop' }} />
          <Stack.Screen name="store/history" options={{ title: 'Store history' }} />
          <Stack.Screen name="wastage/index" options={{ title: 'Wastage' }} />
          <Stack.Screen name="wastage/[id]" options={{ title: 'Wastage' }} />
        </Stack.Protected>
        <Stack.Protected redirectTo={first} guard={signedIn && canOpen(user, 'can_manage_payroll')}>
          <Stack.Screen name="payroll/index" options={{ title: 'Payroll' }} />
          <Stack.Screen name="payroll/employees/index" options={{ title: 'Employees' }} />
          <Stack.Screen name="payroll/employees/[id]" options={{ title: 'Employee' }} />
          <Stack.Screen name="payroll/attendance/index" options={{ title: 'Attendance' }} />
          <Stack.Screen name="payroll/attendance/[id]" options={{ title: 'Leave and overtime' }} />
          <Stack.Screen name="payroll/run" options={{ title: 'Salaries' }} />
        </Stack.Protected>
        <Stack.Protected redirectTo={first} guard={isAdmin}>
          <Stack.Screen name="settings/index" options={{ title: 'Settings' }} />
          <Stack.Screen name="settings/system" options={{ title: 'System' }} />
          <Stack.Screen name="settings/bill" options={{ title: 'Bill' }} />
          <Stack.Screen name="settings/restaurant" options={{ title: 'Restaurant' }} />
          <Stack.Screen name="settings/loyalty" options={{ title: 'Points and promo codes' }} />
          <Stack.Screen name="settings/bank" options={{ title: 'Card and transfer sales' }} />
          <Stack.Screen name="settings/cloud" options={{ title: 'Cloud sync' }} />
          <Stack.Screen name="settings/sms" options={{ title: 'SMS' }} />
          <Stack.Screen name="settings/backup" options={{ title: 'Backup and restore' }} />
          <Stack.Screen name="settings/labels" options={{ title: 'Barcode labels' }} />
          <Stack.Screen name="settings/scale" options={{ title: 'Weighing scale' }} />
          <Stack.Screen name="settings/waiter" options={{ title: 'Waiter phones' }} />
          <Stack.Screen name="settings/appearance" options={{ title: 'Appearance' }} />
          <Stack.Screen name="settings/license" options={{ title: 'License' }} />
          <Stack.Screen name="settings/audit" options={{ title: 'Audit log' }} />
        </Stack.Protected>
      </Stack>
    </View>
  );
}

const styles = StyleSheet.create({ flex: { flex: 1 } });
