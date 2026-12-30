import { Body, Button, Card, Choice, Field, Message, Screen } from '@/ui/components';
import { useSettingsForm } from '@/ui/useSettingsForm';

const KEYS = ['barcode_paper', 'barcode_label_width', 'barcode_label_height', 'barcode_columns_per_row', 'barcode_gap_x', 'barcode_gap_y'] as const;

export default function LabelSettings() {
  const { values, set, bind, save, busy, error } = useSettingsForm(KEYS);
  return (
    <Screen>
      <Card>
        <Choice
          label="Paper" value={values.barcode_paper} onChange={(value) => set('barcode_paper', value)}
          options={[{ value: 'a4', label: 'A4 sheet' }, { value: 'roll', label: 'Label roll' }]}
        />
        <Field label="Label width (mm)" required keyboardType="decimal-pad" {...bind('barcode_label_width')} />
        <Field label="Label height (mm)" required keyboardType="decimal-pad" {...bind('barcode_label_height')} />
        <Field label="Labels in a row" required keyboardType="number-pad" {...bind('barcode_columns_per_row')} />
        <Field label="Gap between labels (mm)" required keyboardType="decimal-pad" {...bind('barcode_gap_x')} />
        {values.barcode_paper === 'a4' ? <Field label="Gap between rows (mm)" required keyboardType="decimal-pad" {...bind('barcode_gap_y')} /> : null}
        <Body>Print a few labels first to check the size. In the print window, choose the same paper size as your labels.</Body>
      </Card>
      <Message text={error} />
      <Button title="Save" onPress={save} busy={busy} />
    </Screen>
  );
}
