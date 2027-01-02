import { randomUUID } from 'expo-crypto';
import type { Database } from '@/db/database';
import type { SqlDriver } from '@/db/types';
import { logAction } from './audit';
import { postSale } from './bank';
import { billedPrice, chargeFor, getTotals, lineSubtotal, lineTax, EXTRA_LABELS, NO_EXTRAS, type Amount, type CartLine, type Extras, type OrderType } from './cart';
import { CUSTOM_BARCODE } from './customItems';
import { findOrAddCustomer, WALK_IN } from './customers';
import { applyPoints, findPromo, pointsValue, countPromoUse } from './loyalty';
import { round6 } from './numbers';
import { can, type Actor } from './permissions';
import type { Settings } from './settings';
import { otherBillVisible, visible } from './salesLimit';
import { requireShift } from './shifts';
import { billRef, billSms, hasOwnSms, queueSms } from './smsMessages';
import { changeStock } from './stock';
import { closeOrder } from './tableOrders';
import { utcNow } from './time';

export const SPLIT_METHODS = ['cash', 'card', 'bank_transfer', 'cheque'] as const;
export type SplitMethod = (typeof SPLIT_METHODS)[number];
export type PaymentMethod = SplitMethod | 'credit' | 'split_payment';

export const PAYMENT_LABELS: Record<PaymentMethod, string> = {
  cash: 'Cash', card: 'Card', bank_transfer: 'Bank transfer', cheque: 'Cheque', credit: 'Credit', split_payment: 'Split',
};

export type Payment =
  | { method: 'cash'; received: number }
  | { method: 'card' | 'credit' }
  | { method: 'bank_transfer'; reference: string }
  | { method: 'cheque'; number: string; bank: string; date: string }
  | { method: 'split_payment'; amounts: Partial<Record<SplitMethod, number>> };

export interface CheckoutInput {
  lines: CartLine[];
  /** null in a retail shop */
  orderType: OrderType | null;
  table: { id: number; number: number } | null;
  /** From the last kitchen ticket. Printed on takeaway and delivery bills. */
  orderNumber: number | null;
  billDiscount: Amount | null;
  waiveCharge: boolean;
  /** A charge typed for this bill, instead of the one in Settings. */
  customCharge?: Amount | null;
  customer: { name: string; phone: string };
  promoCode?: string;
  extras?: Extras;
  /** Loyalty points the customer uses on this bill. */
  points?: number;
  payment: Payment;
  /** Someone who may give discounts and allowed this one. */
  approvedBy?: Actor | null;
}

const money = (value: number) => Math.round((value + Number.EPSILON) * 1e4) / 1e4;

/** Saves the sale, takes the stock, and frees the table, all in one step. Returns the sale's id. */
export async function checkout(db: Database, actor: Actor, settings: Settings, input: CheckoutInput): Promise<number> {
  const ready = await prepareSale(db, actor, settings, input);
  return db.write((tx) => saveSale(tx, actor, settings, ready));
}

type ReadySale = Awaited<ReturnType<typeof prepareSale>>;

/** Checks everything that does not need the database to stand still. */
export async function prepareSale(db: Pick<SqlDriver, 'get'>, actor: Actor, settings: Settings, input: CheckoutInput) {
  const { lines, payment, orderType, table } = input;
  if (!lines.length) throw new Error('The cart is empty.');
  if ((orderType === 'dine_in') !== !!table && settings.table_management_enabled === '1' && orderType) {
    throw new Error('Choose a table.');
  }
  const mayDiscount = can(actor, 'can_apply_bill_discount') || can(input.approvedBy ?? null, 'can_apply_bill_discount');
  if (!mayDiscount && (input.billDiscount?.value || input.waiveCharge || input.customCharge)) throw new Error('You are not allowed to change the bill total.');
  if (input.billDiscount && !(input.billDiscount.value >= 0)) throw new Error('Enter a valid discount.');
  if (input.customCharge && !(input.customCharge.value >= 0 && (input.customCharge.type === 'flat' || input.customCharge.value <= 100))) throw new Error('Enter a valid charge.');
  const charge = chargeFor(settings, orderType, input);
  const promo = input.promoCode?.trim() ? await findPromo(db, input.promoCode) : null;
  const points = input.points ?? 0;
  if (!(points >= 0)) throw new Error('Enter valid points.');
  if (points > 0 && settings.loyalty_enabled !== '1') throw new Error('Loyalty points are turned off.');
  if (points > 0 && !input.customer.name.trim()) throw new Error('Choose the customer to use points.');
  const pointsOff = pointsValue(points, settings);
  const extras = input.extras ?? NO_EXTRAS;
  if (!(extras.table >= 0 && extras.counter >= 0)) throw new Error('Enter valid amounts for Table Bill and Counter Bill.');
  const totals = getTotals(lines, settings, input.billDiscount, charge, { promo, points: pointsOff, extras });
  if (pointsOff > totals.points + 0.005) throw new Error('These points are worth more than the bill. Use fewer points.');
  const paid = settlePayment(payment, totals.total);
  const name = input.customer.name.trim();
  const phone = input.customer.phone.trim();
  if (payment.method === 'credit' && !name) throw new Error('Enter the customer name for a credit sale.');
  return { input, charge, extras, promo, points, totals, paid, name, phone };
}

export async function saveSale(tx: SqlDriver, actor: Actor, settings: Settings, ready: ReadySale): Promise<number> {
  const { input, charge, extras, promo, points, totals, paid, name, phone } = ready;
  const { lines, payment, orderType, table } = input;
  const saved = withoutExtras(payment.method, totals.total, paid, extras);
  const shift = await requireShift(tx, actor.id);
  const customerId = name ? await findOrAddCustomer(tx, name, phone) : null;
  const invoice = await nextInvoiceNumber(tx, settings.invoice_prefix);
  const saleUuid = randomUUID();
  const { lastInsertRowId: saleId } = await tx.run(
    `INSERT INTO sales (invoice_number, user_id, shift_id, total_amount, tax_amount, discount_amount, payment_method,
       payment_received, balance, payment_notes, customer_name, customer_phone, customer_id, table_id, table_number,
       service_charge_amount, delivery_charge_amount, takeaway_charge_amount, packing_charge_amount, others_charge_amount,
       extras_cash_amount, is_delivery, order_number, uuid, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [invoice, actor.id, shift.id, saved.total, totals.tax, totals.discount, payment.method, saved.received, saved.balance, paid.notes,
      name || WALK_IN, phone, customerId, table?.id ?? null, table?.number ?? null,
      ...(['service', 'delivery', 'takeaway'] as const).map((kind) => (charge?.kind === kind ? totals.charge : 0)), extras.table, extras.counter, saved.extrasCash,
      orderType === 'delivery' ? 1 : 0, orderType === 'dine_in' ? null : input.orderNumber, saleUuid, utcNow()],
  );

  for (const line of lines) await saveLine(tx, actor, saleId, invoice, line);
  for (const [method, amount] of saved.parts) {
    await tx.run('INSERT INTO sale_payments (sale_id, payment_method, amount, uuid, updated_at) VALUES (?, ?, ?, ?, ?)', [
      saleId, method, amount, randomUUID(), utcNow(),
    ]);
  }
  await postSale(tx, saved.parts, { invoice, uuid: saleUuid, userId: actor.id });
  if (payment.method === 'credit') {
    await tx.run(
      `INSERT INTO credit_bills (sale_id, customer_id, customer_name, customer_phone, total_amount, paid_amount,
         remaining_amount, status, uuid, updated_at) VALUES (?, ?, ?, ?, ?, 0, ?, 'pending', ?, ?)`,
      [saleId, customerId, name, phone, saved.total, saved.total, randomUUID(), utcNow()],
    );
  }
  if (promo) await countPromoUse(tx, promo.id);
  if (customerId) {
    await applyPoints(tx, settings, { id: saleId, invoice, customerId, total: saved.total, isCredit: payment.method === 'credit' }, points);
  }
  if (table) {
    const order = await tx.get<{ id: number }>("SELECT id FROM table_orders WHERE table_id = ? AND status = 'open'", [table.id]);
    if (!order) throw new Error('This table was already billed.');
    await closeOrder(tx, order.id, 'billed', saleId);
  }
  // With an account of its own the shop sends the bill itself. Otherwise the cloud does, when the sale is synced.
  if (phone && hasOwnSms(settings) && settings.sms_bill_enabled === '1') {
    const info = (await tx.get<{ date: string; cashier: string }>(
      "SELECT s.sale_date AS date, COALESCE(NULLIF(u.full_name, ''), u.username, '') AS cashier FROM sales s LEFT JOIN users u ON u.id = s.user_id WHERE s.id = ?", [saleId]))!;
    await queueSms(tx, { ref: billRef(invoice), type: 'bill', phone, message: billSms({
      ...info, invoice, customer: name, items: lines.map((l) => ({ name: l.product_name, quantity: l.quantity, amount: lineSubtotal(l) })),
      discount: totals.discount, tax: totals.tax, total: totals.total, method: PAYMENT_LABELS[payment.method], paid: paid.received, balance: paid.balance,
    }, settings) });
  }
  await logAction(tx, actor, 'SALE', { type: 'sale', id: invoice, details: `Total ${saved.total}${extrasOf(extras).map((x) => `, ${EXTRA_LABELS[x.label]} ${x.amount} not in sales`).join('')}, ${payment.method}, ${name || WALK_IN}${promo ? `, promo ${input.promoCode!.trim().toUpperCase()}` : ''}${input.approvedBy ? `, discount approved by ${input.approvedBy.username}` : ''}` });
  return saleId;
}

/**
 * Table Bill and Counter Bill are on the customer's bill and are paid with it, but as on the desktop they are not part of
 * the saved sale: not of its total, its payments or what is owed. They are kept in columns of their own, and the Sales
 * report and the shift show them on a separate line. In a split payment they are taken from the cash first.
 */
function withoutExtras(method: Payment['method'], total: number, paid: ReadySale['paid'], extras: Extras) {
  let left = money(extras.table + extras.counter);
  const sale = money(Math.max(total - left, 0));
  if (method === 'credit') return { total: sale, received: 0, balance: sale, parts: [['credit', sale]] as [string, number][], extrasCash: 0 };
  const received = money(Math.max(paid.received - left, 0));
  let extrasCash = 0;
  const cashFirst = [...paid.parts].sort(([a], [b]) => Number(b === 'cash') - Number(a === 'cash'));
  const parts = cashFirst.map(([way, amount]): [string, number] => {
    const taken = Math.min(amount, left);
    left = money(left - taken);
    if (way === 'cash') extrasCash = taken;
    return [way, money(amount - taken)];
  });
  return { total: sale, received, balance: paid.balance, parts: parts.length > 1 ? parts.filter(([, amount]) => amount > 0) : parts, extrasCash };
}

async function saveLine(tx: SqlDriver, actor: Actor, saleId: number, invoice: string, line: CartLine) {
  const product = await tx.get<{ cost: number; is_unlimited: number }>(
    `SELECT COALESCE(cost, 0) AS cost, is_unlimited FROM products
     WHERE id = ? AND ((is_active = 1 AND deleted = 0) OR barcode = '${CUSTOM_BARCODE}')`, [line.product_id],
  );
  if (!product) throw new Error(`${line.product_name} is no longer sold. Remove it from the cart.`);
  // Unlimited products are not counted, so only their cost is recorded
  const taken = product.is_unlimited ? { unitCost: product.cost, allocations: [] } : await changeStock(tx, {
    productId: line.product_id, quantity: -line.quantity, type: 'sale', reason: `Sale #${invoice}`, userId: actor.id, sellingPrice: line.unit_price,
  }).catch((e: Error) => { throw new Error(`${line.product_name}: ${e.message}`); });
  const { lastInsertRowId: itemId } = await tx.run(
    `INSERT INTO sale_items (sale_id, product_id, product_name, quantity, unit_price, unit_cost, is_unit, unit_label, subtotal,
       tax_class_id, tax_rate, tax_amount, is_parcel, uuid, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [saleId, line.product_id, line.product_name, line.quantity, billedPrice(line), taken.unitCost, line.unit === null ? 0 : 1,
      line.unit ?? '', lineSubtotal(line), line.tax_class_id, line.tax_rate, lineTax(line), line.is_parcel ? 1 : 0, randomUUID(), utcNow()],
  );
  // A later return puts the stock back into exactly these batches
  for (const [batchId, quantity] of taken.allocations) {
    await tx.run('INSERT INTO sale_item_batch_allocations (sale_item_id, stock_batch_id, quantity) VALUES (?, ?, ?)', [itemId, batchId, quantity]);
  }
}

/**
 * Checks the payment. `balance` keeps the desktop's signs: change is negative for cash, positive
 * for a split payment, and for credit it is what the customer owes.
 */
function settlePayment(payment: Payment, total: number) {
  const whole = { received: total, balance: 0, notes: '', parts: [[payment.method, total]] as [string, number][] };
  const need = (ok: unknown, message: string) => { if (!ok) throw new Error(message); };
  switch (payment.method) {
    case 'cash':
      need(payment.received >= total, 'The cash received is less than the total.');
      return { ...whole, received: payment.received, balance: money(total - payment.received) };
    case 'credit':
      return { ...whole, received: 0, balance: total };
    case 'bank_transfer':
      need(payment.reference.trim(), 'Enter the bank transfer reference.');
      return { ...whole, notes: `Ref: ${payment.reference.trim()}` };
    case 'cheque':
      need(payment.number.trim() && payment.bank.trim(), 'Enter the cheque number and the bank.');
      return { ...whole, notes: `Cheque No: ${payment.number.trim()} | Bank: ${payment.bank.trim()} | Date: ${payment.date.trim()}` };
    case 'split_payment': {
      const parts = Object.entries(payment.amounts).filter(([, amount]) => amount > 0) as [string, number][];
      const received = money(parts.reduce((sum, [, amount]) => sum + amount, 0));
      const change = money(received - total);
      need(change >= 0, 'The split amounts do not cover the total.');
      need(change <= (payment.amounts.cash ?? 0), 'Only cash can be more than the total, because change is given in cash.');
      // The change leaves the drawer again, so only the cash that stays is recorded
      return {
        received, balance: change, notes: '',
        parts: parts.map(([m, amount]): [string, number] => [m, m === 'cash' ? money(amount - change) : amount]).filter(([, amount]) => amount > 0),
      };
    }
    default:
      return whole;
  }
}

/** e.g. MK7Q20261229-0001. The prefix is different on every phone, so numbers never meet in the cloud. */
async function nextInvoiceNumber(tx: SqlDriver, prefix: string): Promise<string> {
  const row = await tx.get<{ day: string }>("SELECT strftime('%Y%m%d', 'now', 'localtime') AS day");
  const start = `${prefix}${row!.day}-`;
  const last = await tx.get<{ n: number | null }>(
    'SELECT MAX(CAST(SUBSTR(invoice_number, ?) AS INTEGER)) AS n FROM sales WHERE SUBSTR(invoice_number, 1, ?) = ?',
    [start.length + 1, start.length, start],
  );
  return `${start}${String((last?.n ?? 0) + 1).padStart(4, '0')}`;
}

export interface TaxLine { name: string; rate: number; split_mode: string; amount: number }
export interface BillItem {
  product_name: string; quantity: number; unit_price: number; unit: string;
  /** After the item's own discount, before tax. */
  subtotal: number;
  /** Packed to take home. */
  is_parcel: boolean;
}

/** What a bill shows, from a saved sale or from an order that is not paid yet. */
export interface Bill {
  /** Missing on a provisional bill. */
  invoice_number?: string;
  date: string;
  cashier: string;
  customer_name: string;
  customer_phone: string;
  table_number: number | null;
  order_number: number | null;
  items: BillItem[];
  /** Before every discount, so the lines, discount, tax and charges add up to the total. */
  subtotal: number;
  discount: number;
  taxes: TaxLine[];
  charges: { label: 'service' | 'delivery' | 'takeaway'; amount: number }[];
  /** Printed like items, after them. Not in `subtotal`. */
  extras: { label: keyof Extras; amount: number }[];
  total: number;
  payment_method?: PaymentMethod;
  paid: number;
  balance: number;
}

const extrasOf = (extras: Extras): Bill['extras'] =>
  (['counter', 'table'] as const).map((label) => ({ label, amount: extras[label] })).filter((e) => e.amount > 0);

const grossOf = (items: { quantity: number; unit_price: number }[]) =>
  round6(items.reduce((sum, i) => sum + i.quantity * i.unit_price, 0));

const groupTaxes = (rows: (Omit<TaxLine, 'amount'> & { id: number | null; amount: number })[]): TaxLine[] => {
  const groups = new Map<string, TaxLine>();
  for (const { id, ...row } of rows.filter((r) => r.amount > 0)) {
    const key = `${id}:${row.rate}`;
    groups.set(key, { ...row, amount: round6((groups.get(key)?.amount ?? 0) + row.amount) });
  }
  return [...groups.values()];
};

export async function getBill(db: Database, saleId: number): Promise<Bill | null> {
  const sale = await db.get<{
    invoice_number: string; sale_date: string; cashier: string; customer_name: string | null; customer_phone: string | null;
    table_number: number | null; order_number: number | null; total_amount: number; discount_amount: number;
    service: number | null; delivery: number | null; takeaway: number | null; packing_charge_amount: number | null; others_charge_amount: number | null;
    payment_method: PaymentMethod; payment_received: number; balance: number;
  }>(
    `SELECT s.*, s.service_charge_amount AS service, s.delivery_charge_amount AS delivery, s.takeaway_charge_amount AS takeaway,
       COALESCE(NULLIF(u.full_name, ''), u.username, '') AS cashier
     FROM sales s LEFT JOIN users u ON u.id = s.user_id WHERE s.id = ?`, [saleId],
  );
  if (!sale) return null;
  const rows = await db.all<Omit<BillItem, 'is_parcel'> & { is_parcel: number; id: number | null; rate: number; name: string; split_mode: string; amount: number }>(
    `SELECT i.product_name, i.quantity, i.unit_price, i.subtotal, COALESCE(i.is_parcel, 0) AS is_parcel, COALESCE(i.unit_label, '') AS unit, i.tax_class_id AS id,
       COALESCE(i.tax_rate, 0) AS rate, COALESCE(i.tax_amount, 0) AS amount, COALESCE(t.name, 'Tax') AS name,
       COALESCE(t.split_mode, 'none') AS split_mode
     FROM sale_items i LEFT JOIN tax_classes t ON t.id = i.tax_class_id WHERE i.sale_id = ? AND i.deleted = 0 ORDER BY i.id`, [saleId],
  );
  const items = rows.map((i) => ({ ...i, is_parcel: !!i.is_parcel }));
  const extras = extrasOf({ table: sale.packing_charge_amount ?? 0, counter: sale.others_charge_amount ?? 0 });
  // Not in the saved amounts, but the customer's bill has them
  const extra = extras.reduce((sum, x) => sum + x.amount, 0);
  const isCredit = sale.payment_method === 'credit';
  return {
    invoice_number: sale.invoice_number, date: sale.sale_date, cashier: sale.cashier, customer_name: sale.customer_name ?? '',
    customer_phone: sale.customer_phone ?? '', table_number: sale.table_number, order_number: sale.order_number, items,
    subtotal: grossOf(items), discount: sale.discount_amount, taxes: groupTaxes(items),
    charges: (['service', 'delivery', 'takeaway'] as const).map((label) => ({ label, amount: sale[label] ?? 0 })).filter((c) => c.amount > 0),
    extras, total: money(sale.total_amount + extra), payment_method: sale.payment_method,
    paid: isCredit ? sale.payment_received : money(sale.payment_received + extra), balance: isCredit ? money(sale.balance + extra) : sale.balance,
  };
}

/** A saved bill that is open to get more products. Its own items do not change. */
export interface OpenBill { id: number; invoice_number: string; total: number; items: BillItem[] }

/** Only a paid bill of the person's open shift, because the totals of a closed shift must never change. */
async function requireOpenBill(tx: Pick<SqlDriver, 'get'>, actor: Actor, saleId: number) {
  const shift = await requireShift(tx, actor.id);
  const sale = await tx.get<{
    invoice_number: string; uuid: string; deleted: number; shift_id: number | null; payment_method: PaymentMethod; balance: number; payment_notes: string | null; returned: number;
  }>(
    `SELECT invoice_number, uuid, deleted, shift_id, payment_method, COALESCE(balance, 0) AS balance, payment_notes,
       EXISTS (SELECT 1 FROM sales_returns r WHERE r.original_sale_id = s.id AND r.deleted = 0) AS returned FROM sales s WHERE id = ?`, [saleId],
  );
  if (!sale || sale.deleted) throw new Error('This bill does not exist.');
  const no = (why: string) => new Error(`Bill ${sale.invoice_number} ${why}, so nothing can be added to it.`);
  if (sale.returned) throw no('has a return');
  if (sale.payment_method === 'credit') throw no('is a credit bill');
  if (sale.shift_id !== shift.id) throw no('is not from your open shift');
  return sale;
}

export async function getOpenBill(db: Database, actor: Actor, saleId: number): Promise<OpenBill> {
  const { invoice_number } = await requireOpenBill(db, actor, saleId);
  const bill = (await getBill(db, saleId))!;
  return { id: saleId, invoice_number, total: bill.total, items: bill.items };
}

/** Sells more products on a saved bill. It keeps its number, and only the new items are paid and taken from stock. */
export async function addToBill(
  db: Database, actor: Actor, settings: Settings, input: { saleId: number; lines: CartLine[]; payment: Payment; approvedBy?: Actor | null },
): Promise<void> {
  const { saleId, lines, payment } = input;
  if (!lines.length) throw new Error('Add a product first.');
  if (payment.method === 'credit' || payment.method === 'split_payment') throw new Error('Pay for the new items with one method, and not on credit.');
  const totals = getTotals(lines, settings);
  const paid = settlePayment(payment, totals.total);
  await db.write(async (tx) => {
    const sale = await requireOpenBill(tx, actor, saleId);
    // The cheque list reads number and bank from the bill, which has room for one cheque
    if (payment.method === 'cheque' && /Cheque No:/.test(sale.payment_notes ?? '')) throw new Error('This bill already has a cheque. Use another payment method.');
    for (const line of lines) await saveLine(tx, actor, saleId, sale.invoice_number, line);
    const method = sale.payment_method === payment.method ? payment.method : 'split_payment';
    // Change is below zero on a cash bill and above zero on a split one
    const change = Math.abs(sale.balance) + Math.abs(paid.balance);
    await tx.run(
      `UPDATE sales SET total_amount = ROUND(total_amount + ?, 4), tax_amount = ROUND(COALESCE(tax_amount, 0) + ?, 4),
         discount_amount = ROUND(COALESCE(discount_amount, 0) + ?, 4), payment_received = ROUND(COALESCE(payment_received, 0) + ?, 4),
         balance = ?, payment_method = ?, payment_notes = ?, updated_at = ? WHERE id = ?`,
      [totals.total, totals.tax, totals.discount, paid.received, money(method === 'split_payment' ? change : -change), method,
        [sale.payment_notes, paid.notes].filter(Boolean).join(' | '), utcNow(), saleId],
    );
    for (const [part, amount] of paid.parts) {
      if (amount > 0) {
        await tx.run('INSERT INTO sale_payments (sale_id, payment_method, amount, uuid, updated_at) VALUES (?, ?, ?, ?, ?)', [
          saleId, part, amount, randomUUID(), utcNow(),
        ]);
      }
    }
    await postSale(tx, paid.parts, { invoice: sale.invoice_number, uuid: sale.uuid, userId: actor.id });
    await logAction(tx, actor, 'SALE_ADD_ITEMS', { type: 'sale', id: sale.invoice_number, details: `Added ${totals.total}, ${payment.method}: ${
      lines.map((l) => `${l.quantity} x ${l.product_name}`).join(', ')}${input.approvedBy ? `, discount approved by ${input.approvedBy.username}` : ''}` });
  });
}

/** The bill to show a table before it pays. Nothing is saved. */
export async function getProvisionalBill(
  db: Database, actor: Actor, settings: Settings,
  input: Pick<CheckoutInput, 'lines' | 'orderType' | 'table' | 'orderNumber' | 'billDiscount' | 'waiveCharge' | 'customCharge' | 'customer' | 'extras'>,
): Promise<Bill> {
  const charge = chargeFor(settings, input.orderType, input);
  const totals = getTotals(input.lines, settings, input.billDiscount, charge, { extras: input.extras });
  const taxes = await db.all<{ id: number; name: string; split_mode: string }>('SELECT id, name, split_mode FROM tax_classes');
  const now = await db.get<{ now: string }>("SELECT datetime('now', 'localtime') AS now");
  return {
    date: now!.now, cashier: actor.username, customer_name: input.customer.name.trim(), customer_phone: input.customer.phone.trim(),
    table_number: input.table?.number ?? null, order_number: input.orderType === 'dine_in' ? null : input.orderNumber,
    items: input.lines.map((l) => ({
      product_name: l.product_name, quantity: l.quantity, unit_price: billedPrice(l), unit: l.unit ?? '',
      subtotal: lineSubtotal(l), is_parcel: l.is_parcel,
    })),
    subtotal: grossOf(input.lines.map((l) => ({ quantity: l.quantity, unit_price: billedPrice(l) }))), discount: totals.discount, total: totals.total, paid: 0, balance: 0,
    taxes: groupTaxes(input.lines.map((l) => {
      const tax = taxes.find((t) => t.id === l.tax_class_id);
      return { id: l.tax_class_id, name: tax?.name ?? 'Tax', split_mode: tax?.split_mode ?? 'none', rate: l.tax_rate, amount: lineTax(l) };
    })),
    charges: charge && totals.charge > 0 ? [{ label: charge.kind, amount: totals.charge }] : [],
    extras: extrasOf(input.extras ?? NO_EXTRAS),
  };
}

/** The cloud also has refunds, and names from the desktop that are not used here. */
export const paymentLabel = (method: string) =>
  (method === 'cash_return' ? 'Refund' : PAYMENT_LABELS[method as PaymentMethod] ?? method.replace(/_/g, ' '));

export interface SaleRow {
  /** null when it was made on another device. */
  id: number | null;
  invoice_number: string;
  sale_date: string;
  cashier: string;
  customer_name: string | null;
  table_number: number | null;
  payment_method: string;
  /** Below zero for a refund made on another device. */
  total_amount: number;
  refunded: number;
}
export type Devices = 'this' | 'others' | 'all';
/** Dates as YYYY-MM-DD, both included. */
export interface SalesFilter { from: string; to: string; search: string; cashierId?: number | null; /** Only this phone's bills when left out. */ devices?: Devices }

/**
 * Bills and their totals for a period. People who may not see reports get only their own bills,
 * but can open anyone's by its exact number, because a customer may return goods to any cashier.
 * A sales limit hides bills here in every case; the Returns page still finds them.
 */
export async function listSales(db: Database, actor: Actor, filter: SalesFilter, limit = 50) {
  const search = filter.search.trim();
  const like = `%${search.replace(/[\\%_]/g, '\\$&')}%`;
  const seesAll = can(actor, 'can_view_reports');
  const own = seesAll ? filter.cashierId ?? null : actor.id;
  const devices = filter.devices ?? 'this';
  const from = visible(actor.salesLimit);
  const matches = (mine: string) => `(s.invoice_number = ?4 COLLATE NOCASE OR (
      ${mine} AND s.sale_date >= ?2 AND s.sale_date < date(?3, '+1 day')
      AND (s.invoice_number LIKE ?5 ESCAPE '\\' OR s.customer_name LIKE ?5 ESCAPE '\\' OR s.customer_phone LIKE ?5 ESCAPE '\\')))`;
  const bills = `
    SELECT s.id, s.invoice_number, s.sale_date, COALESCE(NULLIF(u.full_name, ''), u.username, '') AS cashier, s.customer_name,
      s.table_number, s.payment_method, s.total_amount,
      (SELECT COALESCE(SUM(total_refund_amount), 0) FROM sales_returns WHERE original_sale_id = s.id AND deleted = 0) AS refunded
    FROM ${from.sales} s LEFT JOIN users u ON u.id = s.user_id
    WHERE ?6 != 'others' AND s.deleted = 0 AND ${matches('(?1 IS NULL OR s.user_id = ?1)')}
    UNION ALL
    SELECT NULL, s.invoice_number, s.sale_date, s.cashier, s.customer_name, NULL, s.payment_method, s.total_amount, 0
    FROM cloud_sales s
    WHERE ?6 != 'this' AND ${otherBillVisible(actor.salesLimit, 's')} AND ${matches(seesAll ? '(?1 IS NULL OR s.cashier = (SELECT username FROM users WHERE id = ?1))' : '(?1 IS NULL)')}`;
  const params = [own, filter.from, filter.to, search, like, devices];
  const [rows, totals] = await Promise.all([
    db.all<SaleRow>(`SELECT * FROM (${bills}) ORDER BY sale_date DESC, id DESC, invoice_number DESC LIMIT ?7`, [...params, limit]),
    // A refund of another device is a row of its own, so it counts as refunded and not as a bill
    db.get<{ count: number; total: number; refunded: number }>(
      `SELECT COALESCE(SUM(total_amount >= 0), 0) AS count, COALESCE(SUM(MAX(total_amount, 0)), 0) AS total,
         COALESCE(SUM(refunded - MIN(total_amount, 0)), 0) AS refunded FROM (${bills})`, params,
    ),
  ]);
  return { rows, totals: totals! };
}

export const hasOtherSales = async (db: Database) => !!(await db.get('SELECT 1 AS found FROM cloud_sales LIMIT 1'));

export interface OtherSale {
  invoice_number: string; sale_date: string; cashier: string; customer_name: string; customer_phone: string; total_amount: number;
  payment_method: string; owed: number; tax_amount: number; discount_amount: number;
  items: { product_name: string; quantity: number; unit_price: number }[];
}

/** A sale made on another device, by its full number. */
export async function getOtherSale(db: Database, invoice: string): Promise<OtherSale | null> {
  const row = await db.get<Omit<OtherSale, 'items'> & { items: string }>('SELECT * FROM cloud_sales WHERE invoice_number = ?', [invoice]);
  return row && { ...row, items: JSON.parse(row.items) as OtherSale['items'] };
}

export const listCashiers = (db: Database) =>
  db.all<{ id: number; name: string }>(
    `SELECT id, COALESCE(NULLIF(full_name, ''), username) AS name FROM users WHERE id IN (SELECT DISTINCT user_id FROM sales WHERE deleted = 0) ORDER BY name COLLATE NOCASE`,
  );

/** The bill with exactly this number, as typed or scanned from its barcode. */
export const findSaleId = async (db: Database, invoice: string) =>
  (await db.get<{ id: number }>('SELECT id FROM sales WHERE invoice_number = ? COLLATE NOCASE AND deleted = 0', [invoice.trim()]))?.id ?? null;
