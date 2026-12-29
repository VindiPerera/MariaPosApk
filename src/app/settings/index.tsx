import { router } from 'expo-router';
import { useReady } from '@/stores/app';
import { Row, Screen } from '@/ui/components';

export default function SettingsScreen() {
  const { settings } = useReady();
  return (
    <Screen>
      <Row icon="options-outline" title="System" subtitle="Currency, stock alert, variants, bill prefix" onPress={() => router.push('/settings/system')} />
      <Row icon="receipt-outline" title="Bill" subtitle="Shop details, language, paper size" onPress={() => router.push('/settings/bill')} />
      <Row icon="restaurant-outline" title="Restaurant features" subtitle={settings.restaurant_mode === '1' ? 'On: tables, kitchen tickets, charges' : 'Off: working as a normal shop'} onPress={() => router.push('/settings/restaurant')} />
      <Row icon="gift-outline" title="Points and promo codes" subtitle="Loyalty points and discount codes" onPress={() => router.push('/settings/loyalty')} />
      <Row icon="library-outline" title="Card and transfer sales" subtitle="Which bank account they go into" onPress={() => router.push('/settings/bank')} />
      <Row icon="color-palette-outline" title="Appearance" subtitle="App color" onPress={() => router.push('/settings/appearance')} />
      <Row icon="shield-checkmark-outline" title="License" subtitle="Status and sign-in" onPress={() => router.push('/settings/license')} />
      <Row icon="list-outline" title="Audit log" subtitle="Who did what, and when" onPress={() => router.push('/settings/audit')} />
    </Screen>
  );
}
