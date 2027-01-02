import type { SqlDriver } from '@/db/types';
import type { CreditBill } from './customers';
import { formatMoney } from './money';
import type { Settings } from './settings';

/** The desktop's texts. `{currency}` is the shop's own symbol. */
export const BILL_SMS = [
  'Your eBill from {business_name}', '', 'Invoice: {invoice_number}', 'Date: {date}', 'Cashier: {cashier}', 'Customer: {customer_name}', '',
  'Items:', '{items}', '', 'Subtotal: {currency}{subtotal}', 'Discount: {currency}{discount}', 'Tax: {currency}{tax}', 'Total: {currency}{total}', '',
  'Payment: {payment_method}', 'Paid: {currency}{paid}', 'Balance: {currency}{balance}', '', 'Thank you for your business!',
].join('\n');
export const PAYMENT_SMS = [
  'Payment received by {business_name}', '', 'Invoice: {invoice_number}', 'Date: {date}', 'Customer: {customer_name}', '',
  'Paid now: {currency}{amount}', 'Payment: {payment_method}', 'Bill total: {currency}{total}', 'Total paid: {currency}{paid}', 'Balance due: {currency}{balance}', '', 'Thank you!',
].join('\n');
export const BILL_FIELDS = ['business_name', 'invoice_number', 'date', 'cashier', 'customer_name', 'items', 'currency', 'subtotal', 'discount', 'tax', 'total', 'payment_method', 'paid', 'balance'] as const;
export const PAYMENT_FIELDS = ['business_name', 'invoice_number', 'date', 'customer_name', 'currency', 'amount', 'payment_method', 'total', 'paid', 'balance'] as const;

/** Anything in { } that is not known stays as it was typed. */
export const fillIn = (template: string, values: Record<string, string>) =>
  template.replace(/\{(\w+)\}/g, (all, key: string) => (Object.hasOwn(values, key) ? values[key] : all));

type SmsSettings = Pick<Settings, 'sms_api_user_id' | 'sms_api_key'>;
/** The shop has its own SMSLenz account. Then the cloud sends nothing. */
export const hasOwnSms = (s: SmsSettings) => !!(s.sms_api_user_id && s.sms_api_key);
export const canSms = (s: SmsSettings & Pick<Settings, 'sms_enabled'>) => hasOwnSms(s) || s.sms_enabled === '1';

/** 0771234567, 771234567, 94771234567 or +94 77 123 4567 → +94771234567. null: not a mobile number of Sri Lanka. */
export function mobileNumber(typed: string): string | null {
  const digits = typed.replace(/\D+/g, '').replace(/^00/, '');
  const local = digits.length === 11 && digits.startsWith('94') ? digits.slice(2) : digits.length === 10 && digits.startsWith('0') ? digits.slice(1) : digits;
  return /^7\d{8}$/.test(local) ? `+94${local}` : null;
}

/** 1,234.50 without the currency */
const plain = (value: number, settings: Settings) => formatMoney(value, { ...settings, currency_symbol: '' }).trim();
const shared = (settings: Settings) => ({ business_name: settings.bill_name || 'our shop', currency: settings.currency_symbol });

export interface BillSms {
  invoice: string; date: string; cashier: string; customer: string; items: { name: string; quantity: number; amount: number }[];
  discount: number; tax: number; total: number; method: string; paid: number; balance: number;
}
export const billSms = (bill: BillSms, settings: Settings) => fillIn(settings.sms_tpl_bill, {
  ...shared(settings), invoice_number: bill.invoice, date: bill.date.slice(0, 16), cashier: bill.cashier, customer_name: bill.customer, payment_method: bill.method,
  items: bill.items.map((i) => `${i.name} x${Math.round(i.quantity * 1000) / 1000} = ${plain(i.amount, settings)}`).join('\n'),
  subtotal: plain(bill.total - bill.tax + bill.discount, settings), discount: plain(bill.discount, settings), tax: plain(bill.tax, settings),
  total: plain(bill.total, settings), paid: plain(bill.paid, settings), balance: plain(Math.abs(bill.balance), settings),
});

export interface PaymentSms { date: string; customer: string; method: string; before: CreditBill[]; after: Pick<CreditBill, 'id' | 'paid_amount' | 'remaining'>[] }
/** About the bills that this payment was for. null when nothing was paid. */
export function paymentSms({ date, customer, method, before, after }: PaymentSms, settings: Settings): string | null {
  const paid = before.flatMap((b) => {
    const now = after.find((a) => a.id === b.id);
    return now && b.remaining - now.remaining > 0.004 ? [{ ...b, now, amount: b.remaining - now.remaining }] : [];
  });
  if (!paid.length) return null;
  const sum = (of: (b: (typeof paid)[number]) => number) => plain(paid.reduce((total, b) => total + of(b), 0), settings);
  return fillIn(settings.sms_tpl_credit_payment, {
    ...shared(settings), invoice_number: paid.map((b) => b.invoice_number).join(', '), date: date.slice(0, 16), customer_name: customer, payment_method: method,
    amount: sum((b) => b.amount), total: sum((b) => b.total_amount), paid: sum((b) => b.now.paid_amount), balance: sum((b) => b.now.remaining),
  });
}

export interface Sms { ref: string; type: 'bill' | 'credit' | 'credit_reminder' | 'test'; phone: string; message: string }
/** Puts a message in the queue. The same `ref` is only ever sent once. */
export const queueSms = (tx: Pick<SqlDriver, 'run'>, sms: Sms) => tx.run(
  'INSERT OR IGNORE INTO sms_pending (ref, type, phone, message) SELECT ?1, ?2, ?3, ?4 WHERE NOT EXISTS (SELECT 1 FROM sms_log WHERE ref = ?1)',
  [sms.ref, sms.type, sms.phone, sms.message],
);
/** The queue's name for the bill SMS of a sale. */
export const billRef = (invoice: string) => `bill:${invoice}`;
