import { Fragment, useState } from 'react';
import { Linking } from 'react-native';
import { readSections, splitsTickets } from '@/services/kot';
import type { KitchenUse } from '@/services/printing';
import { paperWidth, testHtml } from '@/services/receipt';
import { saveSettings, type Settings } from '@/services/settings';
import { useApp, useReady, useUser } from '@/stores/app';
import type { PairedDevice } from '../../modules/printer';
import { Body, Button, Card, Choice, Message, Row, Toggle, useAction } from './components';
import { listPrinters, printReceipt } from './print';
import { Sheet } from './Sheet';

const PAPER = [{ value: '32', label: '58 mm' }, { value: '48', label: '80 mm' }] as const;
type Use = 'printer' | 'kitchen_printer' | 'kot_buns_printer' | 'kot_beverages_printer';

/** Part of the settings page. Every change is saved at once. */
export function ReceiptPrinting() {
  const { db, settings } = useReady();
  const user = useUser();
  const reload = useApp((s) => s.reload);
  const { busy, error, run } = useAction();
  const testing = useAction();
  const [choosing, setChoosing] = useState<{ use: Use; devices: PairedDevice[] } | null>(null);
  const save = (changes: Partial<Settings>) => run(async () => { await saveSettings(db, user, changes); await reload(); });
  const toggle = (key: 'print_after_sale' | 'printer_cut' | 'printer_drawer') =>
    ({ value: settings[key] === '1', disabled: busy, onChange: (on: boolean) => void save({ [key]: on ? '1' : '0' }) });
  const choose = (use: Use) => run(async () => setChoosing({ use, devices: await listPrinters() }));
  const test = (kitchen: KitchenUse) => testing.run(() => printReceipt(testHtml(settings), settings, { kitchen }));
  const kitchen = settings.restaurant_mode === '1' && settings.kot_enabled === '1' && settings.kot_print_separately === '1';
  const kitchens: { use: Exclude<Use, 'printer'>; kitchen: KitchenUse; title: string; other: string }[] = !kitchen ? [] : [
    { use: 'kitchen_printer', kitchen: true, title: 'kitchen printer', other: 'Same as the bill printer' },
    ...(splitsTickets(readSections(settings.kot_category_sections)) ? [
      { use: 'kot_buns_printer', kitchen: 'BUNS', title: 'printer for Buns', other: 'Same as the kitchen printer' } as const,
      { use: 'kot_beverages_printer', kitchen: 'BEVERAGES', title: 'printer for Beverages', other: 'Same as the kitchen printer' } as const,
    ] : []),
  ];
  const chosen = kitchens.filter(({ use }) => settings[`${use}_address`]);
  const connected = !!settings.printer_address;

  return (
    <Card title="Receipt printing">
      <Toggle label="Print after every sale" {...toggle('print_after_sale')} />
      <Message kind="info" text="Off: you tap Print on the finished bill." />
      <Choice label="Paper size" value={paperWidth(settings) === 58 ? '32' : '48'} options={PAPER} onChange={(bill_width) => void save({ bill_width })} />
      <Row icon="print-outline" title="Bluetooth printer" subtitle={settings.printer_name || 'Not chosen'} onPress={() => void choose('printer')} />
      {connected ? <Row icon="close-circle-outline" title="Remove Bluetooth printer" onPress={() => void save({ printer_address: '', printer_name: '' })} /> : null}
      {kitchens.map(({ use, title, other }) => (
        <Fragment key={use}>
          <Row icon="restaurant-outline" title={title[0].toUpperCase() + title.slice(1)} subtitle={settings[`${use}_name`] || other} onPress={() => void choose(use)} />
          {settings[`${use}_address`] ? (
            <Row icon="close-circle-outline" title={`Remove ${title}`} onPress={() => void save({ [`${use}_address`]: '', [`${use}_name`]: '' })} />
          ) : null}
        </Fragment>
      ))}
      {connected || chosen.length ? <Toggle label="Cut the paper after printing" {...toggle('printer_cut')} /> : null}
      {connected ? <Toggle label="Open the cash drawer after a cash sale" {...toggle('printer_drawer')} /> : null}
      <Message kind="info" text="Pair the printer in Android settings first, then choose it here. Without one, Android’s print window is used." />
      <Message text={error || testing.error} />
      <Button title="Send test print" variant="secondary" busy={testing.busy} onPress={() => void test(false)} />
      {chosen.map(({ use, title, kitchen: section }) => <Button key={use} title={`Test the ${title}`} variant="secondary" disabled={testing.busy} onPress={() => void test(section)} />)}
      {choosing ? (
        <Sheet title="Choose the printer" onClose={() => setChoosing(null)}>
          {choosing.devices.map((d) => (
            <Row
              key={d.address} icon={d.isPrinter ? 'print-outline' : 'bluetooth-outline'} title={d.name} subtitle={d.address}
              onPress={() => { setChoosing(null); void save({ [`${choosing.use}_address`]: d.address, [`${choosing.use}_name`]: d.name }); }}
            />
          ))}
          <Body>{choosing.devices.length ? 'Not in the list?' : 'No paired devices.'} Pair the printer in Android’s Bluetooth settings. The PIN is usually 0000 or 1234.</Body>
          <Button title="Open Bluetooth settings" variant="secondary" onPress={() => { setChoosing(null); void Linking.sendIntent('android.settings.BLUETOOTH_SETTINGS').catch(() => undefined); }} />
        </Sheet>
      ) : null}
    </Card>
  );
}
