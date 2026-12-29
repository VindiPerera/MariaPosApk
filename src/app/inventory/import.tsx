import { File } from 'expo-file-system';
import { useState } from 'react';
import { IMPORT_COLUMNS, importProducts, readImportFile, type ImportFile, type ImportResult } from '@/services/productImport';
import { useReady, useUser } from '@/stores/app';
import { Body, Button, Card, Choice, Message, Screen, useAction } from '@/ui/components';

const EXISTING = [{ value: 'skip', label: 'Leave as is' }, { value: 'update', label: 'Update' }] as const;
const MAX_SHOWN = 20;

export default function ImportScreen() {
  const { db, settings } = useReady();
  const actor = useUser();
  const [existing, setExisting] = useState<'skip' | 'update'>('skip');
  const [file, setFile] = useState<ImportFile | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);
  const { busy, error, run } = useAction();

  const choose = () => run(async () => {
    // Phones label CSV files in many ways, so every file is shown
    const picked = await File.pickFileAsync({ mimeTypes: '*/*' });
    if (picked.canceled) return;
    setResult(null);
    setFile(null);
    setFile(await readImportFile(db, await picked.result.text()));
  });
  const save = () => run(async () => {
    if (!file) return;
    setResult(await importProducts(db, actor, file.rows, {
      existing, minStock: Number(settings.default_min_stock) || 0, variantsEnabled: settings.variants_enabled === '1',
    }));
    setFile(null);
  });

  const errors = (result ?? file)?.errors ?? [];
  return (
    <Screen>
      <Card title="CSV file">
        <Body>The same file as the computer POS works here. The first row must have the column names. Only name and price are required.</Body>
        <Body>{IMPORT_COLUMNS.join(', ')}</Body>
        <Button title="Choose file" variant={file ? 'secondary' : 'primary'} onPress={choose} busy={busy && !file} disabled={busy} />
      </Card>
      <Message text={error} />
      {file ? (
        <Card title={`${file.rows.length} row(s) ready`}>
          <Choice label="Products that already exist" value={existing} options={EXISTING} onChange={setExisting} />
          {existing === 'update' ? <Body>Empty cells keep the current value. The stock of variants does not change.</Body> : null}
          <Button title="Import" onPress={save} busy={busy} disabled={!file.rows.length} />
        </Card>
      ) : null}
      {result ? (
        <Message kind="info" text={`Added ${result.added}, updated ${result.updated}, left as is ${result.skipped}, failed ${result.errors.length}.`} />
      ) : null}
      {errors.length ? (
        <Card title={result ? 'Not imported' : 'Rows with mistakes (these are left out)'}>
          {errors.slice(0, MAX_SHOWN).map((e) => <Body key={e}>{e}</Body>)}
          {errors.length > MAX_SHOWN ? <Body>and {errors.length - MAX_SHOWN} more</Body> : null}
        </Card>
      ) : null}
    </Screen>
  );
}
