import { useCallback, useState } from 'react';
import { parseNumber } from '@/services/numbers';
import { deleteTaxClass, listTaxClasses, saveTaxClass, type TaxClass } from '@/services/taxClasses';
import { useReady, useUser } from '@/stores/app';
import { Button, Card, Choice, Field, Message, Row, Screen, Toggle, useAction } from '@/ui/components';
import { confirm } from '@/ui/confirm';
import { useLoad } from '@/ui/useLoad';

const SPLITS = [{ value: 'none', label: 'One line (VAT)' }, { value: 'cgst_sgst', label: 'CGST + SGST (India)' }] as const;
const EMPTY = { id: undefined as number | undefined, name: '', rate: '', split_mode: 'none' as TaxClass['split_mode'], is_default: false };

export default function TaxesScreen() {
  const { db } = useReady();
  const actor = useUser();
  const [form, setForm] = useState(EMPTY);
  const load = useCallback(() => listTaxClasses(db), [db]);
  const { data, error: loadError, reload } = useLoad(load);
  const { busy, error, run } = useAction();
  const { id } = form;
  const finish = (work: () => Promise<void>) => run(async () => { await work(); setForm(EMPTY); reload(); });

  return (
    <Screen>
      <Card title={id ? 'Edit tax' : 'Add tax'}>
        <Field label="Name" required value={form.name} onChangeText={(name) => setForm({ ...form, name })} />
        <Field label="Rate (%)" value={form.rate} onChangeText={(rate) => setForm({ ...form, rate })} keyboardType="decimal-pad" />
        <Choice label="On the bill" value={form.split_mode} options={SPLITS} onChange={(split_mode) => setForm({ ...form, split_mode })} />
        <Toggle label="Use for products without a tax" value={form.is_default} onChange={(is_default) => setForm({ ...form, is_default })} />
        <Message text={error} />
        <Button
          title="Save" busy={busy}
          onPress={() => finish(() => saveTaxClass(db, actor, { ...form, rate: parseNumber(form.rate, 'Rate') }, id))}
        />
        {id ? (
          <>
            <Button title="Cancel" variant="secondary" onPress={() => setForm(EMPTY)} disabled={busy} />
            <Button
              title="Delete tax" variant="danger" disabled={busy}
              onPress={() => confirm('Delete this tax?', form.name, 'Delete', () => void finish(() => deleteTaxClass(db, actor, id)))}
            />
          </>
        ) : null}
      </Card>
      <Message text={loadError} />
      {data?.map((t) => (
        <Row
          key={t.id} title={`${t.name} (${t.rate}%)`} subtitle={t.is_default ? 'Default' : undefined}
          onPress={() => setForm({ id: t.id, name: t.name, rate: String(t.rate), split_mode: t.split_mode, is_default: !!t.is_default })}
        />
      ))}
    </Screen>
  );
}
