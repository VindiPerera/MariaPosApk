import { Button, Card, Field, Message, Screen, Toggle } from '@/ui/components';
import { useSettingsForm } from '@/ui/useSettingsForm';

const KEYS = [
  'currency_symbol', 'currency_code', 'currency_decimals', 'default_min_stock', 'variants_enabled', 'invoice_prefix',
] as const;

export default function SystemSettings() {
  const { values, set, bind, save, busy, error } = useSettingsForm(KEYS);
  return (
    <Screen>
      <Card title="Currency">
        <Field label="Symbol" {...bind('currency_symbol')} />
        <Field label="Code" autoCapitalize="characters" maxLength={3} {...bind('currency_code')} />
        <Field label="Decimal places" keyboardType="number-pad" maxLength={1} hint="Amounts always show at least 2" {...bind('currency_decimals')} />
      </Card>
      <Card title="Products">
        <Field label="Default minimum stock" keyboardType="number-pad" hint="New products at or below this level show as low stock" {...bind('default_min_stock')} />
        <Toggle
          label="Product variants (sizes, colors)" value={values.variants_enabled === '1'}
          onChange={(on) => set('variants_enabled', on ? '1' : '0')}
        />
      </Card>
      <Card title="This phone">
        <Field
          label="Bill number prefix" autoCapitalize="characters" autoCorrect={false} maxLength={6}
          hint="Every phone in the shop must have a different prefix" {...bind('invoice_prefix')}
        />
      </Card>
      <Message text={error} />
      <Button title="Save" onPress={save} busy={busy} />
    </Screen>
  );
}
