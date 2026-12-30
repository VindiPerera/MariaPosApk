import { Button, Card, Choice, Field, Message, Screen, Toggle } from '@/ui/components';
import { useSettingsForm } from '@/ui/useSettingsForm';

const KEYS = [
  'currency_symbol', 'currency_code', 'currency_decimals', 'default_min_stock', 'variants_enabled', 'invoice_prefix', 'auto_signout',
] as const;
const SIGN_OUT = [{ value: '0', label: 'Never' }, { value: '15', label: '15 minutes' }, { value: '30', label: '30 minutes' }, { value: '60', label: '1 hour' }, { value: '240', label: '4 hours' }];

export default function SystemSettings() {
  const { values, set, bind, save, busy, error } = useSettingsForm(KEYS);
  return (
    <Screen>
      <Card title="Currency">
        <Field label="Symbol" required {...bind('currency_symbol')} />
        <Field label="Code" autoCapitalize="characters" maxLength={3} {...bind('currency_code')} />
        <Field label="Decimal places" required keyboardType="number-pad" maxLength={1} hint="Amounts always show at least 2" {...bind('currency_decimals')} />
      </Card>
      <Card title="Products">
        <Field label="Default minimum stock" required keyboardType="number-pad" hint="New products at or below this level show as low stock" {...bind('default_min_stock')} />
        <Toggle
          label="Product variants (sizes, colors)" value={values.variants_enabled === '1'}
          onChange={(on) => set('variants_enabled', on ? '1' : '0')}
        />
      </Card>
      <Card title="This phone">
        <Field
          label="Bill number prefix" required autoCapitalize="characters" autoCorrect={false} maxLength={6}
          hint="Every phone in the shop must have a different prefix" {...bind('invoice_prefix')}
        />
        <Choice label="Sign out when nobody uses the app" value={values.auto_signout} options={SIGN_OUT} onChange={(v) => set('auto_signout', v)} />
      </Card>
      <Message text={error} />
      <Button title="Save" onPress={save} busy={busy} />
    </Screen>
  );
}
