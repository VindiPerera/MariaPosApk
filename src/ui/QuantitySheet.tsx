import { useState } from 'react';
import { parseNumber } from '@/services/numbers';
import { Button, Field, Message, useAction } from './components';
import { Sheet } from './Sheet';

export function QuantitySheet({ title, unit, initial = '', onSave, onClose }: {
  title: string;
  unit: string | null;
  initial?: string;
  onSave: (quantity: number) => Promise<void>;
  onClose: () => void;
}) {
  const [text, setText] = useState(initial);
  const { busy, error, run } = useAction();
  const save = () => run(async () => {
    await onSave(parseNumber(text, 'Quantity'));
    onClose();
  });
  return (
    <Sheet title={title} onClose={onClose}>
      <Field
        label={unit ? `Quantity (${unit})` : 'Quantity'} required value={text} onChangeText={setText} autoFocus selectTextOnFocus
        keyboardType={unit === null ? 'number-pad' : 'decimal-pad'} onSubmitEditing={save}
      />
      <Message text={error} />
      <Button title="OK" onPress={save} busy={busy} />
    </Sheet>
  );
}
