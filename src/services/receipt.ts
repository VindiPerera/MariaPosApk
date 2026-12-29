import { formatOrderNumber, type KotTicket } from './kot';
import { formatMoney } from './money';
import { formatQuantity } from './numbers';
import type { Bill } from './sales';
import type { Settings } from './settings';

const EN = {
  phone: 'Phone', copy: 'COPY', provisional: 'PROVISIONAL BILL', invoice: 'Invoice No', date: 'Date', customer: 'Customer',
  cashier: 'Cashier', table: 'Table', order: 'Order', qty: 'Qty', price: 'Price', total: 'Total', item: 'Item',
  cash: 'Cash', card: 'Card', bank_transfer: 'Bank transfer', cheque: 'Cheque', credit: 'Credit', split_payment: 'Split payment',
  subtotal: 'Subtotal', discount: 'Discount', service: 'Service charge', delivery: 'Delivery charge', takeaway: 'Takeaway charge',
  grand: 'TOTAL', paymethod: 'Payment', creditsale: 'CREDIT SALE', paid: 'Paid', due: 'Amount due', balance: 'Balance',
  taxNo: 'Tax No',
};
type Labels = typeof EN;

// Wording from the desktop. Words it does not translate stay in English.
const SI: Partial<Labels> = {
  phone: 'දුරකථන', copy: 'අනුපිටපත', invoice: 'ඉන්වොයිස් අංකය', date: 'දිනය', customer: 'පාරිභෝගිකයා', cashier: 'මුදල්කරු',
  qty: 'ප්\u200dරමාණය', price: 'මිල', total: 'එකතුව', item: 'භාණ්ඩය', cash: 'මුදල්', card: 'කාඩ්පත', bank_transfer: 'බැංකු හුවමාරුව',
  cheque: 'චෙක්පත', credit: 'ණය', split_payment: 'බෙදුණු ගෙවීම්', subtotal: 'උප එකතුව', discount: 'වට්ටම', grand: 'මුළු එකතුව',
  paymethod: 'ගෙවීම් ක්\u200dරමය', creditsale: 'ණය විකිණීම', paid: 'ගෙවූ මුදල', due: 'ගෙවිය යුතු මුදල', balance: 'ශේෂය',
};
const TA: Partial<Labels> = {
  phone: 'தொலைபேசி', copy: 'நகல்', invoice: 'விலைப்பட்டியல் எண்', date: 'திகதி', customer: 'வாடிக்கையாளர்', cashier: 'காசாளர்',
  qty: 'அளவு', price: 'விலை', total: 'மொத்தம்', item: 'பொருள்', cash: 'பணம்', card: 'அட்டை', bank_transfer: 'வங்கி பரிமாற்றம்',
  cheque: 'காசோலை', credit: 'கடன்', split_payment: 'பிரிக்கப்பட்ட கட்டணம்', subtotal: 'உப மொத்தம்', discount: 'தள்ளுபடி', grand: 'மொத்தம்',
  paymethod: 'கட்டண முறை', creditsale: 'கடன் விற்பனை', paid: 'செலுத்தியது', due: 'நிலுவை', balance: 'மீதி',
};
const labelsFor = (settings: Settings): Labels => ({ ...EN, ...(settings.bill_language === 'si' ? SI : settings.bill_language === 'ta' ? TA : {}) });

const escapeHtml = (text: string) =>
  text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`).replace(/\r?\n/g, '<br>');

/** Roll width in millimetres: 58 for the narrow paper setting, otherwise 80. */
export const paperWidth = (settings: Settings) => (Number(settings.bill_width) <= 32 ? 58 : 80);

const page = (settings: Settings, body: string) => `<!DOCTYPE html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><style>
@page { size: ${paperWidth(settings)}mm auto; margin: 0; }
* { box-sizing: border-box; }
body { width: ${paperWidth(settings)}mm; margin: 0; padding: 3mm; color: #000; font: ${paperWidth(settings) === 58 ? 11 : 13}px sans-serif; }
.c { text-align: center; } .b { font-weight: bold; } .big { font-size: 1.5em; } .huge { font-size: 2em; }
table { width: 100%; border-collapse: collapse; } td { padding: 1px 0; vertical-align: top; }
td:last-child:not(:first-child) { text-align: right; white-space: nowrap; }
hr { border: 0; border-top: 1px dashed #000; margin: 5px 0; }
</style></head><body>${body}</body></html>`;

const row = (left: string, right: string, style = '') => `<tr class="${style}"><td>${left}</td><td>${right}</td></tr>`;

export function billHtml(bill: Bill, settings: Settings, options: { copy?: boolean } = {}): string {
  const t = labelsFor(settings);
  const e = escapeHtml;
  const money = (value: number) => e(formatMoney(value, settings));
  // Item prices leave out the currency, which would not fit on narrow paper
  const plain = (value: number) => e(formatMoney(value, { ...settings, currency_symbol: '' }).trim());
  const center = (text: string, style = '') => (text ? `<div class="c ${style}">${e(text)}</div>` : '');

  const taxes = bill.taxes.flatMap((tax) => (tax.split_mode === 'cgst_sgst'
    ? ['CGST', 'SGST'].map((name) => row(`${name} ${tax.rate / 2}%`, money(tax.amount / 2)))
    : [row(e(`${tax.name} ${tax.rate}%`), money(tax.amount))]));

  let payment = '';
  if (bill.payment_method) {
    const paid = row(t.paid, money(bill.paid));
    const isCredit = bill.payment_method === 'credit';
    payment = `<hr>${isCredit ? center(t.creditsale, 'b') : ''}<table>${row(t.paymethod, t[bill.payment_method])}${
      isCredit ? `${bill.paid > 0 ? paid : ''}${row(t.due, money(Math.abs(bill.balance)), 'b')}` : paid + row(t.balance, money(Math.abs(bill.balance)))
    }</table>`;
  }

  return page(settings, [
    center(settings.bill_name, 'b big'),
    center(settings.bill_address),
    center([settings.bill_phone, settings.bill_phone2].filter(Boolean).join(' / ') && `${t.phone}: ${[settings.bill_phone, settings.bill_phone2].filter(Boolean).join(' / ')}`),
    center(settings.bill_email),
    center(settings.bill_tax_reg_number && `${t.taxNo}: ${settings.bill_tax_reg_number}`),
    '<hr>',
    options.copy ? center(`*** ${t.copy} ***`, 'b') : '',
    bill.invoice_number ? '' : center(`*** ${t.provisional} ***`, 'b'),
    bill.order_number ? center(`${t.order} #${formatOrderNumber(bill.order_number)}`, 'b big') : '',
    bill.table_number ? center(`${t.table} ${bill.table_number}`, 'b big') : '',
    '<table>',
    bill.invoice_number ? row(t.invoice, e(bill.invoice_number)) : '',
    row(t.date, e(bill.date)),
    row(t.cashier, e(bill.cashier)),
    bill.customer_name ? row(t.customer, e([bill.customer_name, bill.customer_phone].filter(Boolean).join(' '))) : '',
    '</table><hr><table>',
    row(`${t.item}<br>${t.qty} x ${t.price}`, t.total, 'b'),
    ...bill.items.map((i) => row(
      `${e(i.product_name)}<br>${e(`${formatQuantity(i.quantity)}${i.unit ? ` ${i.unit}` : ''}`)} x ${plain(i.unit_price)}`,
      `<br>${plain(i.quantity * i.unit_price)}`,
    )),
    '</table><hr><table>',
    row(t.subtotal, money(bill.subtotal)),
    bill.discount > 0 ? row(t.discount, `- ${money(bill.discount)}`) : '',
    ...taxes,
    ...bill.charges.map((c) => row(t[c.label], money(c.amount))),
    row(t.grand, money(bill.total), 'b big'),
    '</table>',
    payment,
    '<hr>',
    center(settings.bill_note),
    center('Powered By MariaPos - mariapos.com'),
  ].join(''));
}

/** Quantities only, no prices. Lines to pack are listed apart from what is served at the table. */
export function kotHtml(ticket: KotTicket, settings: Settings, options: { copy?: boolean } = {}): string {
  const e = escapeHtml;
  const rows = (parcel: boolean) => ticket.items.filter((i) => i.is_parcel === parcel)
    .map((i) => row(e(i.product_name), e(`${formatQuantity(i.quantity)}${i.unit_label}`), 'b big')).join('');
  const served = rows(false);
  const packed = rows(true);
  return page(settings, [
    '<div class="c b big">KITCHEN ORDER TICKET</div>',
    options.copy ? '<div class="c b">*** REPRINT ***</div>' : '',
    `<div class="c">${e(ticket.time)}<br>${e(ticket.cashier)}</div><hr>`,
    served && `<table>${served}</table><hr>`,
    packed && `<div class="c b">PARCEL / TAKEAWAY - PACK<br>(do not serve at table)</div><table>${packed}</table><hr>`,
    ticket.table_number ? `<div class="c b huge">TABLE ${ticket.table_number}</div>` : '',
    `<div class="c b huge">ORDER #${formatOrderNumber(ticket.order_number)}</div>`,
  ].join(''));
}
