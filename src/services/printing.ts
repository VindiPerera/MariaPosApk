import type { Bill } from './sales';
import type { Settings } from './settings';

/** Kitchen tickets go to their own printer only when the shop has set one up. */
export const printerFor = (settings: Settings, kitchen = false): string =>
  (kitchen && settings.kot_enabled === '1' && settings.kot_print_separately === '1' && settings.kitchen_printer_address) || settings.printer_address;

/** The drawer is connected to the bill printer. It opens when cash is taken. */
export const opensDrawer = (bill: Pick<Bill, 'payment_method'>, settings: Settings): boolean =>
  settings.printer_drawer === '1' && !!settings.printer_address && (bill.payment_method === 'cash' || bill.payment_method === 'split_payment');
