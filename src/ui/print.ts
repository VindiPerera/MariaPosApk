import { File, Paths } from 'expo-file-system';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import { paperWidth } from '@/services/receipt';
import type { Settings } from '@/services/settings';

/** Opens Android's print window, which lists the printers set up on this phone. */
export const printHtml = (html: string) => Print.printAsync({ html });

/** Makes a PDF and opens the share window, e.g. for WhatsApp. */
export async function shareHtml(html: string, settings: Settings, lines: number) {
  const points = 72 / 25.4;
  const { uri } = await Print.printToFileAsync({
    html, width: Math.round(paperWidth(settings) * points), height: Math.round((140 + lines * 10) * points),
  });
  await Sharing.shareAsync(uri, { mimeType: 'application/pdf', dialogTitle: 'Share bill' });
}

/** Shares an A4 page as a PDF. */
export async function shareA4(html: string) {
  const { uri } = await Print.printToFileAsync({ html, width: 595, height: 842 });
  await Sharing.shareAsync(uri, { mimeType: 'application/pdf', dialogTitle: 'Share report' });
}

/** Shares labels as a PDF with the page size of the label paper. */
export async function shareLabels(html: string, page: { width: number; height: number }) {
  const points = 72 / 25.4;
  const { uri } = await Print.printToFileAsync({ html, width: Math.round(page.width * points), height: Math.round(page.height * points) });
  await Sharing.shareAsync(uri, { mimeType: 'application/pdf', dialogTitle: 'Share labels' });
}

export async function shareCsv(name: string, csv: string) {
  const file = new File(Paths.cache, `${name.replace(/[^a-z0-9-]+/gi, '-')}.csv`);
  file.create({ overwrite: true });
  file.write(csv);
  await Sharing.shareAsync(file.uri, { mimeType: 'text/csv', dialogTitle: 'Share report' });
}
