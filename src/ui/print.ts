import { File, Paths } from 'expo-file-system';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import { Alert, PermissionsAndroid, Platform } from 'react-native';
import { opensDrawer, printerFor, type KitchenUse } from '@/services/printing';
import { billHtml, paperWidth } from '@/services/receipt';
import type { Bill } from '@/services/sales';
import type { Settings } from '@/services/settings';
import { errorMessage } from '@/stores/app';
import { Printer } from '../../modules/printer';

const POINTS_PER_MM = 72 / 25.4;
/** The receipt pages have an empty edge of 3 mm, but the printer cannot print to the edge of the paper anyway. */
const TRIM_MM = 2.5;

// One job at a time: Android refuses a second one while the first is still being prepared
let queue: Promise<unknown> = Promise.resolve();
const inTurn = (job: () => Promise<void>): Promise<void> => {
  const result = queue.then(job);
  queue = result.catch(() => undefined);
  return result;
};

/** Opens Android's print window, which lists the printers set up on this phone. Closing it is not an error. */
export const printHtml = (html: string) => inTurn(async () => {
  await Print.printAsync({ html }).catch((error) => { if (!/cancel|did not complete/i.test(String(error))) throw error; });
});

async function allowBluetooth() {
  if (!Printer) throw new Error('Bluetooth printing does not work on this device.');
  // Older phones allow it when the app is installed
  if (Number(Platform.Version) < 31) return Printer;
  const answer = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT);
  if (answer !== PermissionsAndroid.RESULTS.GRANTED) throw new Error('Allow "Nearby devices" for MariaPoS in Android settings to use a Bluetooth printer.');
  return Printer;
}

/** Bluetooth devices paired with this phone, printers first. */
export async function listPrinters() {
  const devices = await (await allowBluetooth()).getPairedDevices();
  return devices.sort((a, b) => Number(b.isPrinter) - Number(a.isPrinter) || a.name.localeCompare(b.name));
}

/** Prints a narrow page on the shop's Bluetooth printer, or through Android's print window without one. */
export function printReceipt(html: string, settings: Settings, options: { kitchen?: KitchenUse; drawer?: boolean } = {}): Promise<void> {
  const address = printerFor(settings, options.kitchen);
  if (!address) return printHtml(html);
  return inTurn(async () => {
    const printer = await allowBluetooth();
    const paper = paperWidth(settings);
    const { uri } = await Print.printToFileAsync({ html, width: Math.round(paper * POINTS_PER_MM), height: Math.round(300 * POINTS_PER_MM) });
    const file = new File(uri);
    try {
      await printer.print({
        address, pdf: decodeURIComponent(uri.replace(/^file:\/\//, '')), dots: paper === 58 ? 384 : 576, trim: TRIM_MM / paper,
        cut: settings.printer_cut === '1', drawer: !!options.drawer,
      });
    } finally {
      if (file.exists) file.delete();
    }
  });
}

/** Opens the cash drawer that is connected to the bill printer. */
export const openDrawer = (settings: Settings) => inTurn(async () => {
  if (!settings.printer_address) throw new Error('The drawer opens through the bill printer. Choose a Bluetooth printer in Settings first.');
  await (await allowBluetooth()).print({ address: settings.printer_address, pdf: '', dots: 576, trim: 0, cut: false, drawer: true });
});

/** After a sale: prints the bill if the shop wants that, and opens the drawer for cash. Never stops the sale. */
export async function finishSale(bill: Bill, settings: Settings): Promise<void> {
  const drawer = opensDrawer(bill, settings);
  try {
    if (settings.print_after_sale === '1') await printReceipt(billHtml(bill, settings), settings, { drawer });
    else if (drawer) await openDrawer(settings);
  } catch (error) {
    Alert.alert(settings.print_after_sale === '1' ? 'The sale is saved, but the bill was not printed' : 'The sale is saved, but the drawer did not open', errorMessage(error));
  }
}

/** Makes a PDF and opens the share window, e.g. for WhatsApp. */
export async function shareHtml(html: string, settings: Settings, lines: number) {
  const { uri } = await Print.printToFileAsync({
    html, width: Math.round(paperWidth(settings) * POINTS_PER_MM), height: Math.round((180 + lines * 10) * POINTS_PER_MM),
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
  const { uri } = await Print.printToFileAsync({ html, width: Math.round(page.width * POINTS_PER_MM), height: Math.round(page.height * POINTS_PER_MM) });
  await Sharing.shareAsync(uri, { mimeType: 'application/pdf', dialogTitle: 'Share labels' });
}

/** Shares A4 pages as one picture, e.g. for WhatsApp. */
export async function sharePicture(html: string) {
  if (!Printer) throw new Error('Pictures do not work on this device. Share it as a PDF.');
  const { uri } = await Print.printToFileAsync({ html, width: 595, height: 842 });
  const pdf = new File(uri);
  try {
    const picture = await Printer.toPicture(decodeURIComponent(uri.replace(/^file:\/\//, '')));
    await Sharing.shareAsync(`file://${picture}`, { mimeType: 'image/png', dialogTitle: 'Share report' });
  } finally {
    if (pdf.exists) pdf.delete();
  }
}

const inCache = (name: string, ending: string) => {
  const file = new File(Paths.cache, `${name.replace(/[^a-z0-9-]+/gi, '-')}.${ending}`);
  file.create({ overwrite: true });
  return file;
};

export async function shareExcel(name: string, bytes: Uint8Array) {
  const file = inCache(name, 'xlsx');
  file.write(bytes);
  await Sharing.shareAsync(file.uri, { mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', dialogTitle: 'Share report' });
}

export async function shareCsv(name: string, csv: string) {
  const file = inCache(name, 'csv');
  file.write(csv);
  await Sharing.shareAsync(file.uri, { mimeType: 'text/csv', dialogTitle: 'Share report' });
}
