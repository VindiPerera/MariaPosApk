import type { CreditBill, CreditPayment, CustomerDetails } from './customers';
import { formatOrderNumber, type KotTicket } from './kot';
import { code128 } from './labels';
import { formatMoney } from './money';
import { formatQuantity } from './numbers';
import { formatCell, type Cell, type Table } from './reports';
import type { ReturnSlip } from './returns';
import type { Bill } from './sales';
import type { Settings } from './settings';
import type { ShiftSummary } from './shifts';
import type { Delivery, DeliveryLine } from './suppliers';

const EN = {
  phone: 'Tel', copy: 'COPY', provisional: 'PROVISIONAL BILL', invoice: 'Invoice No', date: 'Date', customer: 'Customer',
  cashier: 'Cashier', table: 'Table', order: 'Order', qty: 'Qty', price: 'Price', total: 'Total', item: 'Item',
  cash: 'Cash', card: 'Card', bank_transfer: 'Bank transfer', cheque: 'Cheque', credit: 'Credit', split_payment: 'Split payment',
  subtotal: 'Subtotal', discount: 'Discount', service: 'Service charge', delivery: 'Delivery charge', takeaway: 'Takeaway charge',
  grand: 'TOTAL', paymethod: 'Payment Method', creditsale: 'CREDIT SALE', paid: 'Paid Amount', due: 'Amount due', balance: 'Balance',
  taxNo: 'Tax No', walkIn: 'Walk-in Customer',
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
.items td { padding: 2px 0 2px 1ch; } .items td:first-child { padding-left: 0; overflow-wrap: anywhere; }
.items td:not(:first-child) { text-align: right; white-space: nowrap; }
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

  // Wide paper has room for four columns. The currency goes on every line too, unless the amounts are too long for that.
  const wide = paperWidth(settings) === 80;
  const longest = Math.max(0, ...bill.items.map((i) => formatMoney(i.unit_price, settings).length + formatMoney(i.quantity * i.unit_price, settings).length));
  const price = longest <= 24 ? money : plain;
  const quantity = (i: Bill['items'][number]) => e(`${formatQuantity(i.quantity)}${i.unit ? ` ${i.unit}` : ''}`);
  const items = wide
    ? `<table class="items"><tr><td>${t.item}</td><td>${t.qty}</td><td>${t.price}</td><td>${t.total}</td></tr><tr><td colspan="4" style="padding:0"><hr></td></tr>${
      bill.items.map((i) => `<tr><td>${e(i.product_name)}</td><td>${quantity(i)}</td><td>${price(i.unit_price)}</td><td>${price(i.quantity * i.unit_price)}</td></tr>`).join('')}</table>`
    : `<table>${row(`${t.item}<br>${t.qty} x ${t.price}`, `<br>${t.total}`)}</table><hr><table>${
      bill.items.map((i) => row(`${e(i.product_name)}<br>${quantity(i)} x ${plain(i.unit_price)}`, `<br>${plain(i.quantity * i.unit_price)}`)).join('')}</table>`;

  let payment = '';
  if (bill.payment_method) {
    const isCredit = bill.payment_method === 'credit';
    const balance = Math.abs(bill.balance);
    payment = `<div class="gap">${isCredit ? center(t.creditsale, 'b') : ''}<div>${t.paymethod}: ${t[bill.payment_method]}</div><table>${
      isCredit && !(bill.paid > 0) ? '' : row(`${t.paid}:`, money(bill.paid))}${
      isCredit ? row(`${t.due}:`, money(balance), 'b') : balance > 0.004 ? row(`${t.balance}:`, money(balance)) : ''}</table></div>`;
  }
  const phones = [settings.bill_phone, settings.bill_phone2].filter(Boolean).join(' / ');
  const customer = [bill.customer_name, bill.customer_phone].filter(Boolean).join(' ') || (bill.invoice_number ? t.walkIn : '');

  return page(settings, [
    logoHtml(settings),
    settings.bill_logo_image ? '<hr class="d">' : '',
    center(settings.bill_name, 'b big'),
    center(settings.bill_address),
    center(phones && `${t.phone}: ${phones}`),
    center(settings.bill_email),
    center(settings.bill_tax_reg_number && `${t.taxNo}: ${settings.bill_tax_reg_number}`),
    '<hr class="d"><div class="gap">',
    options.copy ? center(`*** ${t.copy} ***`, 'b') : '',
    bill.invoice_number ? '' : center(`*** ${t.provisional} ***`, 'b'),
    bill.order_number ? center(`${t.order} #${formatOrderNumber(bill.order_number)}`, 'b big') : '',
    bill.table_number ? center(`${t.table} ${bill.table_number}`, 'b big') : '',
    center(bill.invoice_number ? `${t.invoice}: ${bill.invoice_number}` : ''),
    center(`${t.date}: ${bill.date}`),
    center(customer && `${t.customer}: ${customer}`),
    center(`${t.cashier}: ${bill.cashier}`),
    '</div><hr>',
    items,
    '<hr><table>',
    row(`${t.subtotal}:`, money(bill.subtotal)),
    bill.discount > 0 ? row(`${t.discount}:`, `- ${money(bill.discount)}`) : '',
    ...taxes,
    ...bill.charges.map((c) => row(`${t[c.label]}:`, money(c.amount))),
    '</table><hr class="d"><table>',
    row(`${t.grand}:`, money(bill.total), 'b big'),
    '</table><hr class="d">',
    payment,
    '<div class="gap">',
    center(settings.bill_note),
    '</div>',
    center('Powered By MariaPos - mariapos.com'),
    bill.invoice_number ? `<hr class="d">${invoiceBarcode(bill.invoice_number, settings)}` : '',
  ].join(''), 'till');
}

/** Shows whether the paper size is right and every language can be read. */
export const testHtml = (settings: Settings): string => page(settings, [
  logoHtml(settings),
  `<div class="c b big">${escapeHtml(settings.bill_name)}</div><div class="c b">TEST PRINT</div><hr>`,
  `<table>${row('Paper', `${paperWidth(settings)} mm`)}${row('Left edge', 'Right edge')}</table><hr>`,
  '<div class="c">English<br>සිංහල<br>தமிழ்</div><hr>',
  '<div class="c">If both edges are on the paper, the printer is ready.</div>',
].join(''), 'till');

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
