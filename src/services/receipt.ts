import { EXTRA_LABELS } from './cart';
import type { CreditBill, CreditPayment, CustomerDetails } from './customers';
import { formatOrderNumber, type KotTicket } from './kot';
import { code128 } from './labels';
import { formatMoney } from './money';
import { formatQuantity } from './numbers';
import { formatCell, type Cell, type Table } from './reports';
import type { ReturnSlip } from './returns';
import type { Bill, BillItem } from './sales';
import type { Settings } from './settings';
import type { ShiftSummary } from './shifts';
import type { Delivery, DeliveryLine } from './suppliers';

const EN = {
  phone: 'Tel', copy: 'DUPLICATE / REPRINT', copyNote: 'NOT FOR OFFICIAL USE', provisional: 'PROVISIONAL BILL', provisionalNote: 'NOT A TAX INVOICE', invoice: 'Invoice No', date: 'Date', customer: 'Customer',
  cashier: 'Cashier', table: 'Table', qty: 'Qty', price: 'Price', total: 'Total', item: 'Item',
  cash: 'Cash', card: 'Card', bank_transfer: 'Bank transfer', cheque: 'Cheque', credit: 'Credit', split_payment: 'Split payment',
  subtotal: 'Subtotal', discount: 'Discount', service: 'Service charge', delivery: 'Delivery charge', takeaway: 'Takeaway charge',
  grand: 'TOTAL', paymethod: 'Payment Method', creditsale: 'CREDIT SALE', paid: 'Paid Amount', due: 'Amount Due', balance: 'Total Balance',
  taxNo: 'GSTIN/VAT Reg', customerPhone: 'Phone', order: 'ORDER #', itemDiscount: 'D/Pric', itemDiscounts: 'Total D/Price', invoiceShort: 'Inv No',
};
type Labels = typeof EN;

// Wording from the desktop. Words it does not translate stay in English.
const SI: Partial<Labels> = {
  phone: 'දුරකථන', copy: 'අනුපිටපත', invoice: 'ඉන්වොයිස් අංකය', invoiceShort: 'ඉන්වොයිස් අංකය', customerPhone: 'දුරකථන', date: 'දිනය', customer: 'පාරිභෝගිකයා', cashier: 'මුදල්කරු',
  qty: 'ප්\u200dරමාණය', price: 'මිල', total: 'එකතුව', item: 'භාණ්ඩය', cash: 'මුදල්', card: 'කාඩ්පත', bank_transfer: 'බැංකු හුවමාරුව',
  cheque: 'චෙක්පත', credit: 'ණය', split_payment: 'බෙදුණු ගෙවීම්', subtotal: 'උප එකතුව', discount: 'වට්ටම', grand: 'මුළු එකතුව',
  paymethod: 'ගෙවීම් ක්\u200dරමය', creditsale: 'ණය විකිණීම', paid: 'ගෙවූ මුදල', due: 'ගෙවිය යුතු මුදල', balance: 'ශේෂය',
};
const TA: Partial<Labels> = {
  phone: 'தொலைபேசி', copy: 'நகல்', invoice: 'விலைப்பட்டியல் எண்', invoiceShort: 'விலைப்பட்டியல் எண்', customerPhone: 'தொலைபேசி', date: 'திகதி', customer: 'வாடிக்கையாளர்', cashier: 'காசாளர்',
  qty: 'அளவு', price: 'விலை', total: 'மொத்தம்', item: 'பொருள்', cash: 'பணம்', card: 'அட்டை', bank_transfer: 'வங்கி பரிமாற்றம்',
  cheque: 'காசோலை', credit: 'கடன்', split_payment: 'பிரிக்கப்பட்ட கட்டணம்', subtotal: 'உப மொத்தம்', discount: 'தள்ளுபடி', grand: 'மொத்தம்',
  paymethod: 'கட்டண முறை', creditsale: 'கடன் விற்பனை', paid: 'செலுத்தியது', due: 'நிலுவை', balance: 'மீதி',
};
const labelsFor = (settings: Settings): Labels => ({ ...EN, ...(settings.bill_language === 'si' ? SI : settings.bill_language === 'ta' ? TA : {}) });

export const escapeHtml = (text: string) =>
  text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`).replace(/\r?\n/g, '<br>');

/** Roll width in millimetres: 58 for the narrow paper setting, otherwise 80. */
export const paperWidth = (settings: Settings) => (Number(settings.bill_width) <= 32 ? 58 : 80);

/** Letters on one line, as on the desktop: 48 on 80 mm paper and 32 on 58 mm. */
const columnsOf = (settings: Settings) => (paperWidth(settings) === 58 ? 32 : Math.min(Number(settings.bill_width), 64));

const page = (settings: Settings, body: string, style = '') => `<!DOCTYPE html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><style>
@page { size: ${paperWidth(settings)}mm auto; margin: 0; }
* { box-sizing: border-box; }
body { width: ${paperWidth(settings)}mm; margin: 0; padding: 3mm; color: #000; font: ${paperWidth(settings) === 58 ? 11 : 13}px sans-serif; }
.c { text-align: center; } .b { font-weight: bold; } .big { font-size: 1.5em; } .huge { font-size: 2em; }
table { width: 100%; border-collapse: collapse; } td { padding: 1px 0; vertical-align: top; }
td:last-child:not(:first-child) { text-align: right; white-space: nowrap; }
hr { border: 0; border-top: 1px dashed #000; margin: 5px 0; }
.till { font-family: monospace; font-size: ${paperWidth(settings) === 58 ? 10 : 11}px; line-height: 1.35; }
.till hr { margin: 6px 0; } .till hr.d { height: 4px; border-bottom: 1px dashed #000; }
.till .big { font-size: 1.35em; } .gap { margin: 10px 0; }
.bill { font-family: monospace; font-size: ${((paperWidth(settings) - 6) / columnsOf(settings) / 0.602).toFixed(2)}mm; line-height: 1.25; }
.bill hr { border-top: 1px dashed #000; margin: 4px 0; } .bill hr.d { height: 3px; border-bottom: 1px dashed #000; }
.bill .half td { width: 50%; white-space: normal; overflow-wrap: anywhere; } .bill .half td:first-child { padding-right: 1ch; }
.items td { padding: 0 0 0 1ch; text-align: right; white-space: nowrap; } .items td:first-child { padding-left: 0; text-align: left; width: 99%; }
.items .h td { background: #000; color: #fff; font-weight: bold; padding-top: 2px; padding-bottom: 2px; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.items .n td { max-width: 0; overflow: hidden; padding-top: 2px; } .ta { font-size: 0.75em; }
</style></head><body class="${style}">${body}</body></html>`;

/** The shop's logo. Printers without grey print its dark parts black. */
const logoHtml = (settings: Settings) => (settings.bill_logo_image ? `<div class="c"><img alt="" src="${settings.bill_logo_image}" style="width:${
  Math.min(Number(settings.bill_logo_width_mm), paperWidth(settings) - 6)}mm;max-width:100%;max-height:${Number(settings.bill_logo_height_mm)}mm;object-fit:contain"></div>` : '');

/** The bill number as a barcode, to find the bill again for a return. Each bar is a whole number of printer dots, so it stays sharp. */
function invoiceBarcode(invoice: string, settings: Settings): string {
  if (settings.bill_barcode !== '1' || !/^[\x20-\x7e]+$/.test(invoice)) return '';
  const bars = code128(invoice, { compact: true });
  const total = bars.reduce((sum, w) => sum + w, 0);
  const paper = paperWidth(settings);
  const dotsPerMm = (paper === 58 ? 384 : 576) / (paper - 5);
  const dots = Math.min(Math.floor(((paper - 5) * dotsPerMm) / total), 2);
  if (dots < 1) return '';
  let x = 0;
  const rects = bars.map((w, i) => {
    const bar = i % 2 ? '' : `<rect x="${x}" y="0" width="${w}" height="10"/>`;
    x += w;
    return bar;
  }).join('');
  return `<div class="c" style="margin:3mm -0.5mm 0"><svg viewBox="0 0 ${total} 10" preserveAspectRatio="none" shape-rendering="crispEdges" style="width:${
    ((total * dots) / dotsPerMm).toFixed(3)}mm;height:10mm">${rects}</svg><br>${escapeHtml(invoice)}</div>`;
}

const row = (left: string, right: string, style = '') => `<tr class="${style}"><td>${left}</td><td>${right}</td></tr>`;

/** One line for a name. A longer one is cut and ends with "-", as on the desktop. */
const cutName = (name: string, room: number) => (/^[\x20-\x7e]*$/.test(name) && name.length > room ? `${name.slice(0, room - 1)}-` : name);

/** The bill of the desktop's Negombo version. */
export function billHtml(bill: Bill, settings: Settings, options: { copy?: boolean } = {}): string {
  const t = labelsFor(settings);
  const e = escapeHtml;
  const money = (value: number) => e(formatMoney(value, settings));
  // Only the totals have the currency
  const plain = (value: number) => e(formatMoney(value, { ...settings, currency_symbol: '' }).trim());
  const center = (text: string, style = '') => (text ? `<div class="c ${style}">${e(text)}</div>` : '');

  const taxes = bill.taxes.flatMap((tax) => (tax.split_mode === 'cgst_sgst'
    ? ['CGST', 'SGST'].map((name) => row(`${name} ${tax.rate / 2}%:`, money(tax.amount / 2)))
    : [row(e(`${tax.name} ${tax.rate}%:`), money(tax.amount))]));

  // Two lines for each item: its name, then the amounts
  const columns = columnsOf(settings);
  const extras = bill.extras.map((x) => ({ product_name: EXTRA_LABELS[x.label], quantity: 1, unit_price: x.amount, unit: '', subtotal: x.amount, is_parcel: false }));
  const extraTotal = bill.extras.reduce((sum, x) => sum + x.amount, 0);
  const lines = [...bill.items, ...extras].map((i) => ({ ...i, off: Math.max(i.quantity * i.unit_price - i.subtotal, 0) }));
  const itemDiscounts = lines.reduce((sum, i) => sum + i.off, 0);
  const hasDiscount = itemDiscounts > 0.0001;
  const quantity = (i: BillItem) => `${formatQuantity(i.quantity)}${i.unit}`;
  const widest = (texts: string[]) => Math.max(...texts.map((text) => text.length), 0);
  const width = widest(['Price', ...lines.map((i) => plain(i.unit_price))]) + widest(['Qty', ...lines.map(quantity)])
    + widest(['D/Pric', ...lines.map((i) => plain(i.off))]) + widest(['Total', ...lines.map((i) => formatMoney(i.subtotal, settings))]) + 4;
  const inColumn = hasDiscount && width <= columns; // otherwise it gets a line of its own
  const cells = (values: string[]) => values.map((value) => `<td>${value}</td>`).join('');
  const span = inColumn ? 5 : 4;
  const items = `<table class="items"><tr class="h">${cells([`#&nbsp; ${t.item}`, t.price, t.qty, ...(inColumn ? [t.itemDiscount] : []), t.total])}</tr>${
    lines.map((i, n) => {
      const number = `${n + 1}. `;
      const mark = i.is_parcel ? ' +(TA)' : '';
      return `<tr class="n"><td colspan="${span}">${number}${e(cutName(i.product_name, columns - number.length - mark.length))}${mark && `<span class="ta">${mark}</span>`}</td></tr>`
        + `<tr>${cells(['', plain(i.unit_price), e(quantity(i)), ...(inColumn ? [plain(i.off)] : []), money(i.subtotal)])}</tr>${
          hasDiscount && !inColumn && i.off > 0 ? `<tr><td colspan="${span}">(${t.itemDiscount}: ${plain(i.off)})</td></tr>` : ''}`;
    }).join('')}</table>`;

  let payment = '';
  if (bill.payment_method) {
    const isCredit = bill.payment_method === 'credit';
    payment = `<div>${t.paymethod}: ${t[bill.payment_method]}</div><div class="gap">${isCredit ? center(`*** ${t.creditsale} ***`, 'b') : ''}<table>${
      isCredit && !(bill.paid > 0) ? '' : row(`${t.paid}:`, money(bill.paid))}${
      row(`${isCredit ? t.due : t.balance}:`, money(Math.abs(bill.balance)))}</table></div>`;
  }
  const phones = [settings.bill_phone, settings.bill_phone2].filter(Boolean).join(' / ');
  const banner = (title: string, note: string) => `<div class="gap">${center(`*** ${title} ***`)}${center(`*** ${note} ***`)}</div>`;
  const order = [bill.order_number === null ? '' : `${t.order}: ${formatOrderNumber(bill.order_number)}`, bill.table_number === null ? '' : `${t.table.toUpperCase()}: ${bill.table_number}`];
  const customer = [bill.customer_name && e(`${t.customer}: ${bill.customer_name}`), bill.customer_phone && e(`${t.customerPhone}: ${bill.customer_phone}`)];
  // What is left of the discount after the items' own ones was given on the whole bill
  const billDiscount = bill.discount - itemDiscounts;

  return page(settings, [
    logoHtml(settings),
    // With a logo the name is as small as the address
    center(settings.bill_name, settings.bill_logo_image ? '' : 'b big'),
    center(settings.bill_address),
    center(phones && `${t.phone}: ${phones}`),
    center(settings.bill_email),
    center(settings.bill_tax_reg_number && `${t.taxNo}: ${settings.bill_tax_reg_number}`),
    '<hr class="d">',
    bill.invoice_number ? '' : banner(t.provisional, t.provisionalNote),
    options.copy ? banner(t.copy, t.copyNote) : '',
    `<table class="half">${row(e(`${t.cashier}: ${bill.cashier}`), `${bill.invoice_number ? `${t.invoiceShort}: ${e(bill.invoice_number)}<br>` : ''}${t.date}: ${e(bill.date.slice(0, 16))}`)}</table>`,
    center(order.filter(Boolean).join('   ')),
    customer[0] && customer[1] ? `<table class="half">${row(customer[0], customer[1])}</table>` : `<div>${customer[0] || customer[1]}</div>`,
    '<hr>',
    items,
    '<hr><table>',
    hasDiscount ? row(`${t.itemDiscounts}:`, money(itemDiscounts)) : '',
    row(`${t.subtotal}:`, money(bill.subtotal - itemDiscounts + extraTotal)),
    billDiscount > 0.0001 ? row(`${t.discount}:`, money(billDiscount)) : '',
    ...bill.charges.map((c) => row(`${t[c.label]}:`, money(c.amount))),
    ...taxes,
    '</table><hr class="d"><table>',
    row(`${t.grand}:`, money(bill.total), 'b'),
    '</table><hr class="d">',
    payment,
    settings.bill_note ? `<div class="gap">${center(settings.bill_note)}</div>` : '',
    '<hr class="d">',
    bill.invoice_number ? invoiceBarcode(bill.invoice_number, settings) : '',
  ].join(''), 'bill');
}

/** Shows whether the paper size is right and every language can be read. */
export const testHtml = (settings: Settings): string => page(settings, [
  logoHtml(settings),
  `<div class="c b big">${escapeHtml(settings.bill_name)}</div><div class="c b">TEST PRINT</div><hr>`,
  `<table>${row('Paper', `${paperWidth(settings)} mm`)}${row('Left edge', 'Right edge')}</table><hr>`,
  '<div class="c">English<br>සිංහල<br>தமிழ்</div><hr>',
  '<div class="c">If both edges are on the paper, the printer is ready.</div>',
].join(''), 'till');

const KOT_TITLES: Record<KotTicket['section'], string> = {
  '': 'KITCHEN ORDER TICKET', KITCHEN: 'KITCHEN ORDER TICKET', BUNS: 'BUNS - KOT', BEVERAGES: 'BEVERAGES - KOT',
};
const KOT_ORDER_TYPES: Record<KotTicket['order_type'], string> = { '': '', dine_in: 'DINE IN', takeaway: 'TAKEAWAY', delivery: 'DELIVERY', retail: 'RETAIL' };

/** Quantities only, no prices. Lines to pack are listed apart from what is served at the table. */
export function kotHtml(ticket: KotTicket, settings: Settings, options: { copy?: boolean } = {}): string {
  const e = escapeHtml;
  const rows = (parcel: boolean) => ticket.items.filter((i) => i.is_parcel === parcel)
    .map((i) => row(e(i.product_name), e(`${formatQuantity(i.quantity)}${i.unit_label}`), 'b big')).join('');
  const served = rows(false);
  const packed = rows(true);
  return page(settings, [
    `<div class="c b big">${KOT_TITLES[ticket.section]}</div>`,
    ticket.order_type ? `<div class="c b">${KOT_ORDER_TYPES[ticket.order_type]}</div>` : '',
    options.copy ? '<div class="c b">*** REPRINT ***</div>' : '',
    `<div class="c">${e(ticket.time)}<br>${e(ticket.cashier)}</div><hr>`,
    served && `<table>${served}</table><hr>`,
    packed && `<div class="c b">PARCEL / TAKEAWAY - PACK<br>(do not serve at table)</div><table>${packed}</table><hr>`,
    ticket.table_number ? `<div class="c b huge">TABLE ${ticket.table_number}</div>` : '',
    `<div class="c b huge">ORDER #${formatOrderNumber(ticket.order_number)}</div>`,
  ].join(''));
}

export function returnHtml(slip: ReturnSlip, settings: Settings): string {
  const t = labelsFor(settings);
  const e = escapeHtml;
  const money = (value: number) => e(formatMoney(value, settings));
  const offCredit = slip.total - slip.pay_out;
  return page(settings, [
    logoHtml(settings),
    `<div class="c b big">${e(settings.bill_name)}</div><div class="c">${e(settings.bill_address)}</div>`,
    '<hr><div class="c b big">RETURN</div><table>',
    row('Return No', e(slip.return_number)),
    row(t.invoice, e(slip.invoice_number)),
    row(t.date, e(slip.date)),
    row(t.cashier, e(slip.cashier)),
    '</table><hr><table>',
    ...slip.items.map((i) => row(
      `${e(i.product_name)}<br>${e(`${formatQuantity(i.quantity)}${i.unit ? ` ${i.unit}` : ''}`)}`, `<br>${money(i.amount)}`,
    )),
    '</table><hr><table>',
    row('Refund', money(slip.total), 'b big'),
    offCredit > 0.005 ? row('Taken off credit', money(offCredit)) : '',
    slip.pay_out > 0.005 ? row(`Paid back (${e(slip.refund_method.replace('_', ' '))})`, money(slip.pay_out)) : '',
    `</table><hr><div class="c">${e(slip.notes)}</div>`,
  ].join(''), 'till');
}

/** Rows of a shift report, used on screen and on paper. */
export const shiftRows = (s: ShiftSummary): { label: string; amount: number; strong?: boolean }[] => [
  { label: 'Cash sales', amount: s.cash },
  { label: 'Card', amount: s.card },
  { label: 'Bank transfer', amount: s.bank_transfer },
  { label: 'Cheque', amount: s.cheque },
  { label: 'Credit (not paid yet)', amount: s.credit },
  { label: 'Returns', amount: -s.returns },
  { label: 'Net sales', amount: s.net_sales, strong: true },
  { label: 'Cash at the start', amount: s.start_amount },
  { label: 'Cash in', amount: s.cash_in },
  { label: 'Cash out', amount: -s.cash_out },
  ...(s.extras ? [{ label: 'Table Bill and Counter Bill, not in sales', amount: s.extras }] : []),
  ...(s.extras_cash ? [{ label: 'Part of it in cash', amount: s.extras_cash }] : []),
  { label: 'Cash refunds', amount: -s.cash_refunds },
  { label: 'Cash that should be in the drawer', amount: s.expected_cash, strong: true },
  ...(s.counted === null ? [] : [
    { label: 'Cash counted', amount: s.counted },
    { label: s.difference! < 0 ? 'Short' : 'Extra', amount: Math.abs(s.difference!), strong: true },
  ]),
];

export function shiftHtml(shift: ShiftSummary, settings: Settings): string {
  const e = escapeHtml;
  return page(settings, [
    `<div class="c b big">${e(settings.bill_name)}</div><div class="c b">SHIFT REPORT</div><hr><table>`,
    row('Cashier', e(shift.cashier)), row('Start', e(shift.start_time)), row('End', e(shift.end_time ?? 'Still open')), row('Bills', String(shift.bills)),
    '</table><hr><table>',
    ...shiftRows(shift).map((r) => row(e(r.label), e(formatMoney(r.amount, settings)), r.strong ? 'b' : '')),
    `</table>${shift.notes ? `<hr>${e(shift.notes)}` : ''}`,
  ].join(''));
}

/** What a customer still owes and what they paid lately. */
export function creditHtml(
  customer: Pick<CustomerDetails, 'name' | 'phone'>, credit: { bills: CreditBill[]; payments: CreditPayment[]; owed: number }, settings: Settings,
): string {
  const e = escapeHtml;
  const money = (value: number) => e(formatMoney(value, settings));
  const payments = credit.payments.slice(0, 10);
  return page(settings, [
    `<div class="c b big">${e(settings.bill_name)}</div><div class="c">${e(settings.bill_address)}</div><hr><div class="c b">CREDIT STATEMENT</div>`,
    `<div class="c">${e([customer.name, customer.phone].filter(Boolean).join(' '))}</div><hr>`,
    credit.bills.length ? `<table>${row('Unpaid bills', '', 'b')}${credit.bills.map((b) => row(`${e(b.invoice_number)}<br>${e(b.created_at.slice(0, 10))}`, money(b.remaining))).join('')}</table><hr>` : '',
    payments.length ? `<table>${row('Last payments', '', 'b')}${payments.map((p) => row(
      `${e(p.payment_date.slice(0, 16))}<br>${e(p.payment_method.replace('_', ' '))} (${e(p.invoice_number)})`, money(p.amount))).join('')}</table><hr>` : '',
    `<table>${row('Still to pay', money(credit.owed), 'b big')}</table>`,
  ].join(''));
}

/** Goods received note. */
export function deliveryHtml(delivery: Delivery, lines: DeliveryLine[], settings: Settings): string {
  const e = escapeHtml;
  const money = (value: number) => e(formatMoney(value, settings));
  return page(settings, [
    `<div class="c b big">${e(settings.bill_name)}</div><div class="c b">GOODS RECEIVED NOTE</div><hr><table>`,
    row('GRN No', e(delivery.grn_number)), row('Date', e(delivery.received_at.slice(0, 10))), row('Supplier', e(delivery.supplier)),
    delivery.reference_number ? row('Supplier bill', e(delivery.reference_number)) : '',
    '</table><hr><table>',
    ...lines.map((l) => row(
      `${e(l.product_name)}<br>${e(`${formatQuantity(l.quantity)}${l.unit ? ` ${l.unit}` : ''}`)} x ${money(l.unit_cost)}${
        l.lot ? `<br>Lot ${e(l.lot)}` : ''}${l.expiry ? `<br>Expires ${e(l.expiry)}` : ''}`, `<br>${money(l.total_cost)}`,
    )),
    '</table><hr><table>',
    row('TOTAL', money(delivery.total), 'b big'), row('Paid', money(delivery.paid)), row('Still to pay', money(delivery.owed)),
    `</table>${delivery.notes ? `<hr>${e(delivery.notes)}` : ''}`,
  ].join(''));
}

/** A report on A4 paper. */
export function reportHtml(title: string, period: string, tables: Table[], settings: Settings): string {
  const e = escapeHtml;
  const cells = (row: Cell[], t: Table, tag: string) => row.map((value, i) =>
    `<${tag} class="${t.columns[i].kind === 'text' ? '' : 'n'}">${e(formatCell(value, t.columns[i].kind, settings))}</${tag}>`).join('');
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
@page { size: A4; margin: 14mm; }
body { font: 12px sans-serif; color: #000; } h1 { font-size: 20px; margin: 0; } h2 { font-size: 15px; margin: 18px 0 4px; }
table { width: 100%; border-collapse: collapse; } th, td { text-align: left; padding: 4px 6px; border-bottom: 1px solid #ccc; }
.n { text-align: right; white-space: nowrap; } tr { page-break-inside: avoid; } .t td { font-weight: bold; border-top: 2px solid #000; } p { margin: 2px 0; }
</style></head><body><h1>${e(title)}</h1><p>${e(settings.bill_name)}</p><p>${e(period)}</p>${tables.map((t) => `<h2>${e(t.title)}</h2>${
    t.note ? `<p>${e(t.note)}</p>` : ''}<table><thead><tr>${t.columns.map((c) => `<th class="${c.kind === 'text' ? '' : 'n'}">${e(c.label)}</th>`).join('')}</tr></thead><tbody>${
    t.rows.map((r) => `<tr>${cells(r, t, 'td')}</tr>`).join('')}${t.total ? `<tr class="t">${cells(t.total, t, 'td')}</tr>` : ''}</tbody></table>`).join('')}</body></html>`;
}
