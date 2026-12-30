import { reportHtml } from '@/services/receipt';
import { reportCsv, type Table } from '@/services/reports';
import { useReady } from '@/stores/app';
import { Button, Message, useAction } from './components';
import { printHtml, shareA4, shareCsv } from './print';

/** Buttons to send a list as a PDF or for Excel, or to print it. `load` is only called when a button is pressed. */
export function ShareTables({ title, period, load }: { title: string; period: string; load: () => Promise<Table[]> }) {
  const { settings } = useReady();
  const { busy, error, run } = useAction();
  const html = async () => reportHtml(title, period, await load(), settings);
  return (
    <>
      <Button title="Share as PDF" variant="secondary" busy={busy} onPress={() => run(async () => shareA4(await html()))} />
      <Button title="Share for Excel (CSV)" variant="secondary" disabled={busy} onPress={() => run(async () => shareCsv(`${title} ${period}`, reportCsv(`${title} ${period}`, await load())))} />
      <Button title="Print" variant="secondary" disabled={busy} onPress={() => run(async () => printHtml(await html()))} />
      <Message text={error} />
    </>
  );
}
