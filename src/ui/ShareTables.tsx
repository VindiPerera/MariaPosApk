import { reportHtml } from '@/services/receipt';
import { reportCsv, type Table } from '@/services/reports';
import { writeXlsx } from '@/services/xlsx';
import { useReady } from '@/stores/app';
import { Button, Message, useAction } from './components';
import { printHtml, shareA4, shareCsv, shareExcel, sharePicture } from './print';

/** Buttons to send a list as a PDF, for Excel or as a picture, or to print it. `load` is only called when a button is pressed. */
export function ShareTables({ title, period, load }: { title: string; period: string; load: () => Promise<Table[]> }) {
  const { settings } = useReady();
  const { busy, error, run } = useAction();
  const name = `${title} ${period}`.trim();
  const html = async () => reportHtml(title, period, await load(), settings);
  return (
    <>
      <Button title="Share as PDF" variant="secondary" busy={busy} onPress={() => run(async () => shareA4(await html()))} />
      <Button title="Share as Excel" variant="secondary" disabled={busy} onPress={() => run(async () => shareExcel(name, writeXlsx(name, await load())))} />
      <Button title="Share as CSV" variant="secondary" disabled={busy} onPress={() => run(async () => shareCsv(name, reportCsv(name, await load())))} />
      <Button title="Share as a picture" variant="secondary" disabled={busy} onPress={() => run(async () => sharePicture(await html()))} />
      <Button title="Print" variant="secondary" disabled={busy} onPress={() => run(async () => printHtml(await html()))} />
      <Message text={error} />
    </>
  );
}
