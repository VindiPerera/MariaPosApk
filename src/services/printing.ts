import type { Bill } from './sales';
import type { KotSection } from './kot';
import type { Settings } from './settings';

/** A kitchen ticket: of one section, or true for a ticket with everything. */
export type KitchenUse = boolean | KotSection | '';

/** Kitchen tickets go to their own printer only when the shop has set one up. Buns and Beverages can each have one more. */
export function printerFor(settings: Settings, kitchen: KitchenUse = false): string {
  if (kitchen === false || settings.kot_enabled !== '1' || settings.kot_print_separately !== '1') return settings.printer_address;
  const own = kitchen === 'BUNS' ? settings.kot_buns_printer_address : kitchen === 'BEVERAGES' ? settings.kot_beverages_printer_address : '';
  return own || settings.kitchen_printer_address || settings.printer_address;
}

/** The drawer is connected to the bill printer. It opens when cash is taken. */
export const opensDrawer = (bill: Pick<Bill, 'payment_method'>, settings: Settings): boolean =>
  settings.printer_drawer === '1' && !!settings.printer_address && (bill.payment_method === 'cash' || bill.payment_method === 'split_payment');
