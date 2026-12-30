import { Button, Card, Choice, Field, Message, Screen, Toggle } from '@/ui/components';
import { LogoCard } from '@/ui/LogoCard';
import { useSettingsForm } from '@/ui/useSettingsForm';

const KEYS = [
  'bill_name', 'bill_address', 'bill_phone', 'bill_phone2', 'bill_email', 'bill_tax_reg_number', 'bill_note',
  'bill_language', 'bill_logo_image', 'bill_logo_width_mm', 'bill_logo_height_mm', 'bill_barcode',
] as const;
const LANGUAGES = [{ value: 'en', label: 'English' }, { value: 'si', label: 'Sinhala' }, { value: 'ta', label: 'Tamil' }];

export default function BillSettings() {
  const { values, set, bind, save, busy, error } = useSettingsForm(KEYS);
  return (
    <Screen>
      <Card title="Shop details">
        <Field label="Business name" required {...bind('bill_name')} />
        <Field label="Address" multiline {...bind('bill_address')} />
        <Field label="Phone 1" keyboardType="phone-pad" {...bind('bill_phone')} />
        <Field label="Phone 2 (optional)" keyboardType="phone-pad" {...bind('bill_phone2')} />
        <Field label="Email (optional)" keyboardType="email-address" autoCapitalize="none" {...bind('bill_email')} />
        <Field label="Tax registration no. (optional)" autoCapitalize="characters" {...bind('bill_tax_reg_number')} />
      </Card>
      <LogoCard image={values.bill_logo_image} onChange={(image) => set('bill_logo_image', image)} width={bind('bill_logo_width_mm')} height={bind('bill_logo_height_mm')} />
      <Card title="Printed bill">
        <Choice label="Language" value={values.bill_language} options={LANGUAGES} onChange={(v) => set('bill_language', v)} />
        <Field label="Footer note" multiline {...bind('bill_note')} />
        <Toggle label="Print the bill number as a barcode" value={values.bill_barcode === '1'} onChange={(on) => set('bill_barcode', on ? '1' : '0')} />
      </Card>
      <Message text={error} />
      <Button title="Save" onPress={save} busy={busy} />
    </Screen>
  );
}
