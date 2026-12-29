import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { AppState } from 'react-native';
import { can } from '@/services/permissions';
import { useApp } from '@/stores/app';
import { Body, Button, Card, Screen } from '@/ui/components';
import { colors, useAccent } from '@/ui/theme';

SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  const { phase, user, start, reload } = useApp();
  const accent = useAccent();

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
  const signedIn = licensed && !!user;
  const isAdmin = signedIn && user.role === 'admin';
  return (
    <>
      <StatusBar style={signedIn ? 'light' : 'dark'} />
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: accent },
          headerTintColor: colors.onAccent,
          contentStyle: { backgroundColor: colors.background },
        }}
      >
        <Stack.Protected guard={!licensed}>
          <Stack.Screen name="license" options={{ headerShown: false }} />
        </Stack.Protected>
        <Stack.Protected guard={licensed && phase.needsSetup}>
          <Stack.Screen name="setup" options={{ headerShown: false }} />
        </Stack.Protected>
        <Stack.Protected guard={licensed && !phase.needsSetup && !user}>
          <Stack.Screen name="login" options={{ headerShown: false }} />
        </Stack.Protected>
        <Stack.Protected guard={signedIn}>
          <Stack.Screen name="index" options={{ title: phase.settings.bill_name || 'MariaPoS' }} />
          <Stack.Screen name="password" options={{ title: 'Change password' }} />
          <Stack.Screen name="billing/index" options={{ title: 'Billing' }} />
          <Stack.Screen name="billing/cart" options={{ title: 'Bill' }} />
          <Stack.Screen name="billing/pay" options={{ title: 'Payment' }} />
          <Stack.Screen name="billing/bill/[id]" options={{ title: 'Bill' }} />
          <Stack.Screen name="tables/index" options={{ title: 'Tables' }} />
          <Stack.Screen name="kots/index" options={{ title: 'Kitchen tickets' }} />
        </Stack.Protected>
        <Stack.Protected guard={signedIn && can(user, 'can_manage_users')}>
          <Stack.Screen name="users/index" options={{ title: 'Users' }} />
          <Stack.Screen name="users/[id]" options={{ title: 'User' }} />
        </Stack.Protected>
        <Stack.Protected guard={signedIn && can(user, 'can_manage_inventory')}>
          <Stack.Screen name="inventory/index" options={{ title: 'Inventory' }} />
          <Stack.Screen name="inventory/[id]" options={{ title: 'Product' }} />
          <Stack.Screen name="inventory/stock/[id]" options={{ title: 'Adjust stock' }} />
          <Stack.Screen name="inventory/expiring" options={{ title: 'Expiring soon' }} />
          <Stack.Screen name="inventory/categories" options={{ title: 'Categories' }} />
          <Stack.Screen name="inventory/taxes" options={{ title: 'Taxes' }} />
          <Stack.Screen name="inventory/import" options={{ title: 'Import products' }} />
          <Stack.Screen name="wastage/index" options={{ title: 'Wastage' }} />
          <Stack.Screen name="wastage/[id]" options={{ title: 'Wastage' }} />
        </Stack.Protected>
        <Stack.Protected guard={isAdmin}>
          <Stack.Screen name="settings/index" options={{ title: 'Settings' }} />
          <Stack.Screen name="settings/system" options={{ title: 'System' }} />
          <Stack.Screen name="settings/bill" options={{ title: 'Bill' }} />
          <Stack.Screen name="settings/restaurant" options={{ title: 'Restaurant' }} />
          <Stack.Screen name="settings/appearance" options={{ title: 'Appearance' }} />
          <Stack.Screen name="settings/license" options={{ title: 'License' }} />
          <Stack.Screen name="settings/audit" options={{ title: 'Audit log' }} />
        </Stack.Protected>
      </Stack>
    </>
  );
}
