import { router } from 'expo-router';
import { useReady } from '@/stores/app';
import { Row, Screen } from '@/ui/components';
import { ReceiptPrinting } from '@/ui/ReceiptPrinting';

export default function SettingsScreen() {
  const { settings } = useReady();
  return (
    <Screen>
      <Row icon="options-outline" title="System" subtitle="Currency, stock alert, variants, automatic sign-out" onPress={() => router.push('/settings/system')} />
      <Row icon="receipt-outline" title="Bill" subtitle="Shop logo, details, language, footer note" onPress={() => router.push('/settings/bill')} />
      <ReceiptPrinting />
      <Row icon="restaurant-outline" title="Restaurant features" subtitle={settings.restaurant_mode === '1' ? 'On: tables, kitchen tickets, charges' : 'Off: working as a normal shop'} onPress={() => router.push('/settings/restaurant')} />
      <Row icon="gift-outline" title="Points and promo codes" subtitle="Loyalty points and discount codes" onPress={() => router.push('/settings/loyalty')} />
      <Row icon="library-outline" title="Card and transfer sales" subtitle="Which bank account they go into" onPress={() => router.push('/settings/bank')} />
      {settings.restaurant_mode === '1' && settings.table_management_enabled === '1' ? (
        <Row icon="phone-portrait-outline" title="Waiter phones" subtitle={settings.waiter_api_enabled === '1' ? 'On: waiters can send orders' : 'Off'} onPress={() => router.push('/settings/waiter')} />
      ) : null}
      <Row icon="scale-outline" title="Weighing scale" subtitle={settings.scale_enabled === '1' ? 'On: fills in the weight' : 'Off'} onPress={() => router.push('/settings/scale')} />
      <Row icon="cloud-outline" title="Cloud sync" subtitle="Share data between devices" onPress={() => router.push('/settings/cloud')} />
      <Row icon="chatbubble-outline" title="SMS" subtitle="Bills and payments to customers, messages, own account" onPress={() => router.push('/settings/sms')} />
      <Row icon="save-outline" title="Backup and restore" subtitle={settings.last_backup_at ? `Last backup ${settings.last_backup_at.slice(0, 10)}` : 'No backup yet'} onPress={() => router.push('/settings/backup')} />
      <Row icon="barcode-outline" title="Barcode labels" subtitle="Label size and paper" onPress={() => router.push('/settings/labels')} />
      <Row icon="color-palette-outline" title="Appearance" subtitle="App, background and text color" onPress={() => router.push('/settings/appearance')} />
      <Row icon="shield-checkmark-outline" title="License" subtitle="Status and sign-in" onPress={() => router.push('/settings/license')} />
      <Row icon="list-outline" title="Audit log" subtitle="Who did what, and when" onPress={() => router.push('/settings/audit')} />
    </Screen>
  );
}
