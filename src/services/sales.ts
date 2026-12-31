import { randomUUID } from 'expo-crypto';
import type { Database } from '@/db/database';
import type { SqlDriver } from '@/db/types';
import { logAction } from './audit';
import { postSale } from './bank';
import { chargeFor, getTotals, lineSubtotal, lineTax, type Amount, type CartLine, type OrderType } from './cart';
import { findOrAddCustomer, WALK_IN } from './customers';
import { applyPoints, findPromo, pointsValue, countPromoUse } from './loyalty';
import { round6 } from './numbers';
import { can, type Actor } from './permissions';
import type { Settings } from './settings';
import { requireShift } from './shifts';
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
  customer: { name: string; phone: string };
  promoCode?: string;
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
  if (!mayDiscount && (input.billDiscount?.value || input.waiveCharge)) throw new Error('You are not allowed to change the bill total.');
  if (input.billDiscount && !(input.billDiscount.value >= 0)) throw new Error('Enter a valid discount.');
  const charge = input.waiveCharge ? null : chargeFor(settings, orderType);
  const promo = input.promoCode?.trim() ? await findPromo(db, input.promoCode) : null;
  const points = input.points ?? 0;
  if (!(points >= 0)) throw new Error('Enter valid points.');
  if (points > 0 && settings.loyalty_enabled !== '1') throw new Error('Loyalty points are turned off.');
  if (points > 0 && !input.customer.name.trim()) throw new Error('Choose the customer to use points.');
  const pointsOff = pointsValue(points, settings);
  const totals = getTotals(lines, settings, input.billDiscount, charge, { promo, points: pointsOff });
  if (pointsOff > totals.points + 0.005) throw new Error('These points are worth more than the bill. Use fewer points.');
  const paid = settlePayment(payment, totals.total);
  const name = input.customer.name.trim();
  const phone = input.customer.phone.trim();
  if (payment.method === 'credit' && !name) throw new Error('Enter the customer name for a credit sale.');
  return { input, charge, promo, points, totals, paid, name, phone };
}

export async function saveSale(tx: SqlDriver, actor: Actor, settings: Settings, ready: ReadySale): Promise<number> {
  const { input, charge, promo, points, totals, paid, name, phone } = ready;
  const { lines, payment, orderType, table } = input;
  const shift = await requireShift(tx, actor.id);
  const customerId = name ? await findOrAddCustomer(tx, name, phone) : null;
  const invoice = await nextInvoiceNumber(tx, settings.invoice_prefix);
  const saleUuid = randomUUID();
  const { lastInsertRowId: saleId } = await tx.run(
    `INSERT INTO sales (invoice_number, user_id, shift_id, total_amount, tax_amount, discount_amount, payment_method,
       payment_received, balance, payment_notes, customer_name, customer_phone, customer_id, table_id, table_number,
       service_charge_amount, delivery_charge_amount, takeaway_charge_amount, is_delivery, order_number, uuid, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [invoice, actor.id, shift.id, totals.total, totals.tax, totals.discount, payment.method, paid.received, paid.balance, paid.notes,
      name || WALK_IN, phone, customerId, table?.id ?? null, table?.number ?? null,
      ...(['service', 'delivery', 'takeaway'] as const).map((kind) => (charge?.kind === kind ? totals.charge : 0)),
      orderType === 'delivery' ? 1 : 0, orderType === 'dine_in' ? null : input.orderNumber, saleUuid, utcNow()],
  );

  for (const line of lines) await saveLine(tx, actor, saleId, invoice, line);
  for (const [method, amount] of paid.parts) {
    await tx.run('INSERT INTO sale_payments (sale_id, payment_method, amount, uuid, updated_at) VALUES (?, ?, ?, ?, ?)', [
      saleId, method, amount, randomUUID(), utcNow(),
    ]);
  }
  await postSale(tx, paid.parts, { invoice, uuid: saleUuid, userId: actor.id });
  if (payment.method === 'credit') {
    await tx.run(
      `INSERT INTO credit_bills (sale_id, customer_id, customer_name, customer_phone, total_amount, paid_amount,
         remaining_amount, status, uuid, updated_at) VALUES (?, ?, ?, ?, ?, 0, ?, 'pending', ?, ?)`,
      [saleId, customerId, name, phone, totals.total, totals.total, randomUUID(), utcNow()],
    );
  }
  if (promo) await countPromoUse(tx, promo.id);
  if (customerId) {
    await applyPoints(tx, settings, { id: saleId, invoice, customerId, total: totals.total, isCredit: payment.method === 'credit' }, points);
  }
  if (table) {
    const order = await tx.get<{ id: number }>("SELECT id FROM table_orders WHERE table_id = ? AND status = 'open'", [table.id]);
    if (!order) throw new Error('This table was already billed.');
    await closeOrder(tx, order.id, 'billed', saleId);
  }
  await logAction(tx, actor, 'SALE', { type: 'sale', id: invoice, details: `Total ${totals.total}, ${payment.method}, ${name || WALK_IN}${promo ? `, promo ${input.promoCode!.trim().toUpperCase()}` : ''}${input.approvedBy ? `, discount approved by ${input.approvedBy.username}` : ''}` });
  return saleId;
}

async function saveLine(tx: SqlDriver, actor: Actor, saleId: number, invoice: string, line: CartLine) {
  const product = await tx.get<{ cost: number; is_unlimited: number }>(
    'SELECT COALESCE(cost, 0) AS cost, is_unlimited FROM products WHERE id = ? AND is_active = 1 AND deleted = 0', [line.product_id],
  );
  if (!product) throw new Error(`${line.product_name} is no longer sold. Remove it from the cart.`);
  // Unlimited products are not counted, so only their cost is recorded
  const taken = product.is_unlimited ? { unitCost: product.cost, allocations: [] } : await changeStock(tx, {
    productId: line.product_id, quantity: -line.quantity, type: 'sale', reason: `Sale #${invoice}`, userId: actor.id,
  }).catch((e: Error) => { throw new Error(`${line.product_name}: ${e.message}`); });
  const { lastInsertRowId: itemId } = await tx.run(
    `INSERT INTO sale_items (sale_id, product_id, product_name, quantity, unit_price, unit_cost, is_unit, unit_label, subtotal,
       tax_class_id, tax_rate, tax_amount, uuid, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [saleId, line.product_id, line.product_name, line.quantity, line.unit_price, taken.unitCost, line.unit === null ? 0 : 1,
      line.unit ?? '', lineSubtotal(line), line.tax_class_id, line.tax_rate, lineTax(line), randomUUID(), utcNow()],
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
export interface BillItem { product_name: string; quantity: number; unit_price: number; unit: string }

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
  total: number;
  payment_method?: PaymentMethod;
  paid: number;
  balance: number;
}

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
    service: number | null; delivery: number | null; takeaway: number | null;
    payment_method: PaymentMethod; payment_received: number; balance: number;
  }>(
    `SELECT s.*, s.service_charge_amount AS service, s.delivery_charge_amount AS delivery, s.takeaway_charge_amount AS takeaway,
       COALESCE(NULLIF(u.full_name, ''), u.username, '') AS cashier
     FROM sales s LEFT JOIN users u ON u.id = s.user_id WHERE s.id = ?`, [saleId],
  );
  if (!sale) return null;
  const items = await db.all<BillItem & { id: number | null; rate: number; name: string; split_mode: string; amount: number }>(
    `SELECT i.product_name, i.quantity, i.unit_price, COALESCE(i.unit_label, '') AS unit, i.tax_class_id AS id,
       COALESCE(i.tax_rate, 0) AS rate, COALESCE(i.tax_amount, 0) AS amount, COALESCE(t.name, 'Tax') AS name,
       COALESCE(t.split_mode, 'none') AS split_mode
     FROM sale_items i LEFT JOIN tax_classes t ON t.id = i.tax_class_id WHERE i.sale_id = ? AND i.deleted = 0 ORDER BY i.id`, [saleId],
  );
  return {
    invoice_number: sale.invoice_number, date: sale.sale_date, cashier: sale.cashier, customer_name: sale.customer_name ?? '',
    customer_phone: sale.customer_phone ?? '', table_number: sale.table_number, order_number: sale.order_number, items,
    subtotal: grossOf(items), discount: sale.discount_amount, taxes: groupTaxes(items),
    charges: (['service', 'delivery', 'takeaway'] as const).map((label) => ({ label, amount: sale[label] ?? 0 })).filter((c) => c.amount > 0),
    total: sale.total_amount, payment_method: sale.payment_method, paid: sale.payment_received, balance: sale.balance,
  };
}

/** The bill to show a table before it pays. Nothing is saved. */
export async function getProvisionalBill(
  db: Database, actor: Actor, settings: Settings,
  input: Pick<CheckoutInput, 'lines' | 'orderType' | 'table' | 'orderNumber' | 'billDiscount' | 'waiveCharge' | 'customer'>,
): Promise<Bill> {
  const charge = input.waiveCharge ? null : chargeFor(settings, input.orderType);
  const totals = getTotals(input.lines, settings, input.billDiscount, charge);
  const taxes = await db.all<{ id: number; name: string; split_mode: string }>('SELECT id, name, split_mode FROM tax_classes');
  const now = await db.get<{ now: string }>("SELECT datetime('now', 'localtime') AS now");
  return {
    date: now!.now, cashier: actor.username, customer_name: input.customer.name.trim(), customer_phone: input.customer.phone.trim(),
    table_number: input.table?.number ?? null, order_number: input.orderType === 'dine_in' ? null : input.orderNumber,
    items: input.lines.map((l) => ({
      product_name: l.product_name, quantity: l.quantity, unit_price: l.unit_price, unit: l.unit ?? '',
    })),
    subtotal: grossOf(input.lines), discount: totals.discount, total: totals.total, paid: 0, balance: 0,
    taxes: groupTaxes(input.lines.map((l) => {
      const tax = taxes.find((t) => t.id === l.tax_class_id);
      return { id: l.tax_class_id, name: tax?.name ?? 'Tax', split_mode: tax?.split_mode ?? 'none', rate: l.tax_rate, amount: lineTax(l) };
    })),
    charges: charge && totals.charge > 0 ? [{ label: charge.kind, amount: totals.charge }] : [],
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
 */
export async function listSales(db: Database, actor: Actor, filter: SalesFilter, limit = 50) {
  const search = filter.search.trim();
  const like = `%${search.replace(/[\\%_]/g, '\\$&')}%`;
  const seesAll = can(actor, 'can_view_reports');
  const own = seesAll ? filter.cashierId ?? null : actor.id;
  const devices = filter.devices ?? 'this';
  const matches = (mine: string) => `(s.invoice_number = ?4 COLLATE NOCASE OR (
      ${mine} AND s.sale_date >= ?2 AND s.sale_date < date(?3, '+1 day')
      AND (s.invoice_number LIKE ?5 ESCAPE '\\' OR s.customer_name LIKE ?5 ESCAPE '\\' OR s.customer_phone LIKE ?5 ESCAPE '\\')))`;
  const bills = `
    SELECT s.id, s.invoice_number, s.sale_date, COALESCE(NULLIF(u.full_name, ''), u.username, '') AS cashier, s.customer_name,
      s.table_number, s.payment_method, s.total_amount,
      (SELECT COALESCE(SUM(total_refund_amount), 0) FROM sales_returns WHERE original_sale_id = s.id AND deleted = 0) AS refunded
    FROM sales s LEFT JOIN users u ON u.id = s.user_id
    WHERE ?6 != 'others' AND s.deleted = 0 AND ${matches('(?1 IS NULL OR s.user_id = ?1)')}
    UNION ALL
    SELECT NULL, s.invoice_number, s.sale_date, s.cashier, s.customer_name, NULL, s.payment_method, s.total_amount, 0
    FROM cloud_sales s
    WHERE ?6 != 'this' AND ${matches(seesAll ? '(?1 IS NULL OR s.cashier = (SELECT username FROM users WHERE id = ?1))' : '(?1 IS NULL)')}`;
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
