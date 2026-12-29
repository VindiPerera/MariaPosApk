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
