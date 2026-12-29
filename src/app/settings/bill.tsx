import { Button, Card, Choice, Field, Message, Screen } from '@/ui/components';
import { useSettingsForm } from '@/ui/useSettingsForm';

const KEYS = [
  'bill_name', 'bill_address', 'bill_phone', 'bill_phone2', 'bill_email', 'bill_tax_reg_number', 'bill_note',
  'bill_language', 'bill_width',
] as const;
const LANGUAGES = [{ value: 'en', label: 'English' }, { value: 'si', label: 'Sinhala' }, { value: 'ta', label: 'Tamil' }];
const PAPER = [{ value: '48', label: '80 mm' }, { value: '32', label: '58 mm' }];

export default function BillSettings() {
  const { values, set, bind, save, busy, error } = useSettingsForm(KEYS);
  return (
    <Screen>
      <Card title="Shop details">
        <Field label="Business name" {...bind('bill_name')} />
        <Field label="Address" multiline {...bind('bill_address')} />
        <Field label="Phone 1" keyboardType="phone-pad" {...bind('bill_phone')} />
        <Field label="Phone 2 (optional)" keyboardType="phone-pad" {...bind('bill_phone2')} />
        <Field label="Email (optional)" keyboardType="email-address" autoCapitalize="none" {...bind('bill_email')} />
        <Field label="Tax registration no. (optional)" autoCapitalize="characters" {...bind('bill_tax_reg_number')} />
      </Card>
      <Card title="Printed bill">
        <Choice label="Language" value={values.bill_language} options={LANGUAGES} onChange={(v) => set('bill_language', v)} />
        <Choice label="Paper size" value={values.bill_width} options={PAPER} onChange={(v) => set('bill_width', v)} />
        <Field label="Footer note" multiline {...bind('bill_note')} />
      </Card>
      <Message text={error} />
      <Button title="Save" onPress={save} busy={busy} />
    </Screen>
  );
}
