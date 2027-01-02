import type { Database } from '@/db/database';
import { logAction } from './audit';
import { isValidInvoicePrefix } from './invoicePrefix';
import type { Actor } from './permissions';
import { BILL_SMS, PAYMENT_SMS } from './smsMessages';
import { syncRestaurantTables } from './tables';
import { utcNow } from './time';

/** Keys and defaults match the desktop's app_settings table. Values are always stored as text. */
export const SETTING_DEFAULTS = {
  currency_symbol: '$',
  currency_code: 'USD',
  currency_decimals: '2',
  default_min_stock: '10',
  variants_enabled: '0',
  bill_name: '',
  bill_address: '',
  bill_phone: '',
  bill_phone2: '',
  bill_email: '',
  bill_tax_reg_number: '',
  bill_note: 'Thank you for your business!',
  bill_language: 'en',
  bill_width: '48',
  /** Mobile only: the picture itself, so a backup holds it too. The desktop keeps a file path under bill_logo. */
  bill_logo_image: '',
  bill_logo_width_mm: '60',
  bill_logo_height_mm: '20',
  bill_barcode: '1',
  theme_accent: '#c62828',
  theme_background: '#f5f5f5',
  theme_text: '#1a1a1a',
  /** Minutes without a touch before the person is signed out. 0 is never. The desktop uses one hour. */
  auto_signout: '60',
  table_management_enabled: '0',
  restaurant_table_count: '0',
  kot_enabled: '1',
  kot_print_separately: '0',
  /** JSON of category id and BUNS, BEVERAGES or KITCHEN. With Buns or Beverages in it, each gets its own ticket. */
  kot_category_sections: '{}',
  service_charge_enabled: '0',
  service_charge_type: 'pct',
  service_charge_value: '0',
  delivery_charge_enabled: '0',
  delivery_charge_type: 'flat',
  delivery_charge_value: '0',
  takeaway_charge_enabled: '0',
  takeaway_charge_type: 'pct',
  takeaway_charge_value: '10',
  /** uuid of the account that card or bank transfer sales go into. Empty: they are not added to any account. */
  bank_card_sales_account: '',
  bank_transfer_sales_account: '',
  loyalty_earn_rate: '1',
  loyalty_redeem_rate: '100',
  barcode_label_width: '40',
  barcode_label_height: '30',
  barcode_columns_per_row: '3',
  barcode_gap_x: '2',
  barcode_gap_y: '5',
  /** The last answer from the cloud. Not edited by hand. */
  sms_enabled: '0',
  sms_credits_remaining: '0',
  waiter_api_enabled: '0',
  waiter_api_pin: '',
  /** Belongs to this phone, like the printers. */
  scale_enabled: '0',
  scale_port: '4001',
  scale_unit: 'kg',
  sms_credit_payment_enabled: '1',
  sms_bill_enabled: '1',
  /** The shop's own SMSLenz account. Without one, the cloud sends the messages. */
  sms_api_user_id: '',
  sms_api_key: '',
  sms_sender_id: '',
  sms_tpl_bill: BILL_SMS,
  sms_tpl_credit_payment: PAYMENT_SMS,
  last_backup_at: '',
  // Mobile only
  barcode_paper: 'a4',
  cloud_auto_sync: '1',
  print_after_sale: '0',
  /** Paired Bluetooth printers. Empty: Android's print window is used. */
  printer_address: '',
  printer_name: '',
  kitchen_printer_address: '',
  kitchen_printer_name: '',
  kot_buns_printer_address: '',
  kot_buns_printer_name: '',
  kot_beverages_printer_address: '',
  kot_beverages_printer_name: '',
  printer_cut: '1',
  printer_drawer: '0',
  loyalty_enabled: '1',
  restaurant_mode: '0',
  invoice_prefix: '',
};

/** Letters of the saved picture; about 750 KB. */
const MAX_LOGO = 1_000_000;

export type Settings = typeof SETTING_DEFAULTS;
export type SettingKey = keyof Settings;

export async function loadSettings(db: Database): Promise<Settings> {
  const rows = await db.all<{ key: string; value: string }>('SELECT key, value FROM app_settings');
  const saved = new Map(rows.map((r) => [r.key, r.value]));
  return Object.fromEntries(
    Object.entries(SETTING_DEFAULTS).map(([key, fallback]) => [key, saved.get(key) ?? fallback]),
  ) as Settings;
}

export async function saveSettings(db: Database, actor: Actor, changes: Partial<Settings>): Promise<void> {
  if (actor.role !== 'admin') throw new Error('Only an admin can change settings.');
  const clean = Object.entries(changes).map(([key, value]) => [key, value.trim()] as [SettingKey, string]);
  clean.forEach(([key, value]) => validate(key, value));
  for (const charge of ['service', 'delivery', 'takeaway'] as const) {
    if (changes[`${charge}_charge_type`] === 'pct' && Number(changes[`${charge}_charge_value`]) > 100) {
      throw new Error(`The ${charge} charge cannot be more than 100%.`);
    }
  }

  await db.write(async (tx) => {
    const put = (key: string, value: string) =>
      tx.run('INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?)', [key, value]);

    for (const [key, value] of clean) {
      if (key === 'variants_enabled') {
        const row = await tx.get<{ value: string }>('SELECT value FROM app_settings WHERE key = ?', [key]);
        if ((row?.value ?? '0') === value) continue; // unchanged: keep its sync time
        if (value === '0') {
          const used = await tx.get<{ n: number }>(
            'SELECT COUNT(*) AS n FROM products WHERE COALESCE(has_variants, 0) = 1 AND deleted = 0 AND is_active = 1',
          );
          if (used?.n) throw new Error(`${used.n} product(s) still use variants. Remove their variants first.`);
        }
        await put('variants_enabled_updated_at', utcNow());
      }
      if ((key === 'restaurant_mode' || key === 'table_management_enabled') && value === '0') {
        // Without tables on screen, nobody could bill these orders any more
        const open = await tx.get<{ n: number }>("SELECT COUNT(*) AS n FROM table_orders WHERE status = 'open'");
        if (open?.n) throw new Error(`${open.n} table(s) still have an open order. Bill or cancel them before turning this off.`);
      }
      await put(key, value);
      if (key === 'restaurant_table_count') await syncRestaurantTables(tx, Number(value));
    }
    await logAction(tx, actor, 'SETTINGS_EDIT', { type: 'settings', details: clean.map(([k]) => k).join(', ') });
  });
}

function validate(key: SettingKey, value: string) {
  const wholeNumber = (min: number, max: number) => /^\d+$/.test(value) && Number(value) >= min && Number(value) <= max;
  const onOff = value === '0' || value === '1';
  const amount = /^\d+(\.\d{1,2})?$/.test(value) && Number(value) <= 999999.99;
  if (/_charge_value$/.test(key) && !amount) throw new Error('Enter each charge as a number, such as 10 or 150.50.');
  if (/_charge_type$/.test(key) && value !== 'pct' && value !== 'flat') throw new Error('Choose percent or fixed.');
  if (/_enabled$|^restaurant_mode$|^kot_print_separately$|^cloud_auto_sync$|^print_after_sale$|^bill_barcode$|^printer_cut$|^printer_drawer$/.test(key) && !onOff) throw new Error('Choose on or off.');
  const millimetres = (min: number, max: number) => /^\d+(\.\d+)?$/.test(value) && Number(value) >= min && Number(value) <= max;
  const checks: Partial<Record<SettingKey, [boolean, string]>> = {
    currency_symbol: [value !== '', 'Enter the currency symbol.'],
    currency_decimals: [wholeNumber(0, 4), 'Decimal places must be from 0 to 4.'],
    default_min_stock: [wholeNumber(0, 9999), 'Minimum stock must be from 0 to 9999.'],
    restaurant_table_count: [wholeNumber(0, 500), 'The number of tables must be from 0 to 500.'],
    loyalty_earn_rate: [amount && Number(value) <= 1000, 'Points earned must be a number from 0 to 1000.'],
    loyalty_redeem_rate: [amount && Number(value) >= 1 && Number(value) <= 100000, 'Points for a discount of 1 must be from 1 to 100000.'],
    bill_name: [value !== '', 'Enter the business name.'],
    bill_language: [['en', 'si', 'ta'].includes(value), 'Choose a bill language.'],
    bill_width: [wholeNumber(16, 128), 'Bill width must be from 16 to 128 characters.'],
    barcode_label_width: [millimetres(10, 210), 'The label width must be from 10 to 210 mm.'],
    barcode_label_height: [millimetres(10, 297), 'The label height must be from 10 to 297 mm.'],
    barcode_columns_per_row: [wholeNumber(1, 10), 'Labels in a row must be from 1 to 10.'],
    barcode_gap_x: [millimetres(0, 50), 'The gap must be from 0 to 50 mm.'],
    barcode_gap_y: [millimetres(0, 50), 'The gap must be from 0 to 50 mm.'],
    barcode_paper: [value === 'a4' || value === 'roll', 'Choose the paper.'],
    waiter_api_pin: [/^\d{6}$/.test(value), 'The waiter PIN must have 6 digits.'],
    scale_port: [wholeNumber(1024, 65535) && value !== '8765', 'The port must be from 1024 to 65535, and not 8765.'],
    scale_unit: [value === 'kg' || value === 'g', 'Choose the unit of the scale.'],
    theme_accent: [/^#[0-9a-f]{6}$/i.test(value), 'Choose a color.'],
    theme_background: [/^#[0-9a-f]{6}$/i.test(value), 'Choose a color.'],
    theme_text: [/^#[0-9a-f]{6}$/i.test(value), 'Choose a color.'],
    auto_signout: [wholeNumber(0, 1440), 'Choose when to sign out.'],
    bill_logo_image: [value === '' || (/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(value) && value.length <= MAX_LOGO), 'This picture cannot be used. Choose a smaller one.'],
    bill_logo_width_mm: [millimetres(5, 80), 'The logo width must be from 5 to 80 mm.'],
    bill_logo_height_mm: [millimetres(5, 80), 'The logo height must be from 5 to 80 mm.'],
    sms_tpl_bill: [value !== '' && value.length <= 1000, 'The bill SMS must have 1 to 1000 letters.'],
    sms_tpl_credit_payment: [value !== '' && value.length <= 1000, 'The payment SMS must have 1 to 1000 letters.'],
    invoice_prefix: [isValidInvoicePrefix(value), 'The bill prefix must be 2 to 6 capital letters or numbers.'],
  };
  const [ok, message] = checks[key] ?? [true, ''];
  if (!ok) throw new Error(message);
}
