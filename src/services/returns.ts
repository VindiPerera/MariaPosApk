import { randomUUID } from 'expo-crypto';
import type { Database } from '@/db/database';
import type { SqlDriver } from '@/db/types';
import { logAction } from './audit';
import { postRefund } from './bank';
import { reversePoints } from './loyalty';
import { formatQuantity, round6 } from './numbers';
import { can, type Actor } from './permissions';
import { requireShift } from './shifts';
import { changeStock, type Allocation } from './stock';
import { utcNow } from './time';

export const REFUND_METHODS = [
  { value: 'cash', label: 'Cash' }, { value: 'card', label: 'Card' }, { value: 'bank_transfer', label: 'Bank transfer' },
] as const;
export type RefundMethod = (typeof REFUND_METHODS)[number]['value'];

export interface ReturnLine {
  sale_item_id: number;
  product_id: number;
  product_name: string;
  unit: string | null;
  sold: number;
  returned: number;
  /** After the item's own discount, before tax. */
  unit_price: number;
  tax_rate: number;
  tax_class_id: number | null;
  unit_cost: number;
}

export interface Returnable {
  invoice_number: string;
  total: number;
  /** Already paid back on earlier returns. */
  refunded: number;
  /** Service, delivery and takeaway charges. Only paid back when the whole bill is reverted. */
  charges: number;
  /** Part of each price that is left after the discount on the whole bill, from 0 to 1. */
  share: number;
  /** Still owed on a credit bill. */
  owed: number;
  lines: ReturnLine[];
}

const money = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;

export async function getReturnable(db: Pick<SqlDriver, 'get' | 'all'>, saleId: number): Promise<Returnable> {
  const sale = await db.get<{ invoice_number: string; total: number; discount: number; charges: number; refunded: number; owed: number }>(
    `SELECT invoice_number, total_amount AS total, COALESCE(discount_amount, 0) AS discount,
       COALESCE(service_charge_amount, 0) + COALESCE(delivery_charge_amount, 0) + COALESCE(takeaway_charge_amount, 0) AS charges,
       (SELECT COALESCE(SUM(total_refund_amount), 0) FROM sales_returns WHERE original_sale_id = s.id AND deleted = 0) AS refunded,
       (SELECT COALESCE(SUM(remaining_amount), 0) FROM credit_bills WHERE sale_id = s.id AND deleted = 0) AS owed
     FROM sales s WHERE id = ? AND deleted = 0`, [saleId],
  );
  if (!sale) throw new Error('This bill does not exist.');
  const items = await db.all<{
    id: number; product_id: number; product_name: string; is_unit: number; unit_label: string | null; quantity: number; gross: number;
    subtotal: number; tax_rate: number; tax_amount: number; tax_class_id: number | null; unit_cost: number; returned: number;
  }>(
    `SELECT i.id, i.product_id, i.product_name, i.is_unit, i.unit_label, i.quantity, i.quantity * i.unit_price AS gross, i.subtotal,
       COALESCE(i.tax_rate, 0) AS tax_rate, COALESCE(i.tax_amount, 0) AS tax_amount, i.tax_class_id, COALESCE(i.unit_cost, 0) AS unit_cost,
       (SELECT COALESCE(SUM(ri.quantity), 0) FROM sales_return_items ri JOIN sales_returns r ON r.id = ri.return_id
         WHERE ri.sale_item_id = i.id AND r.deleted = 0) AS returned
     FROM sale_items i WHERE i.sale_id = ? AND i.deleted = 0 AND i.quantity > 0 ORDER BY i.id`, [saleId],
  );
  const sum = (pick: (i: (typeof items)[number]) => number) => items.reduce((total, i) => total + pick(i), 0);
  const base = sum((i) => i.subtotal + i.tax_amount);
  // The saved discount holds item discounts too; what is left is the discount on the whole bill
  const billDiscount = Math.max(sale.discount - sum((i) => i.gross - i.subtotal), 0);
  return {
    invoice_number: sale.invoice_number, total: sale.total, refunded: sale.refunded, charges: sale.charges, owed: sale.owed,
    share: base > 0 ? Math.min(Math.max(1 - billDiscount / base, 0), 1) : 0,
    lines: items.map((i) => ({
      sale_item_id: i.id, product_id: i.product_id, product_name: i.product_name, unit: i.is_unit ? i.unit_label ?? '' : null,
      sold: i.quantity, returned: i.returned, unit_price: i.subtotal / i.quantity, tax_rate: i.tax_rate,
      tax_class_id: i.tax_class_id, unit_cost: i.unit_cost,
    })),
  };
}

/** Quantities by sale_item_id. */
export type ReturnQuantities = Record<number, number>;

const lineAmounts = (line: ReturnLine, quantity: number) => {
  const subtotal = round6(quantity * line.unit_price);
  return { subtotal, tax: money((subtotal * line.tax_rate) / 100) };
};

export interface Refund {
  total: number;
  /** Taken off what the customer still owes. */
  offCredit: number;
  /** Given back to the customer. */
  payOut: number;
}

/** What the customer gets back: the price they really paid, with tax and after every discount. */
export function getRefund(bill: Returnable, quantities: ReturnQuantities): Refund {
  const value = bill.lines.reduce((sum, line) => {
    const { subtotal, tax } = lineAmounts(line, quantities[line.sale_item_id] ?? 0);
    return sum + subtotal + tax;
  }, 0);
  return splitRefund(bill, Math.min(money(value * bill.share), money(Math.max(bill.total - bill.charges - bill.refunded, 0))));
}

/** The whole bill, with its charges. */
export const getRevertRefund = (bill: Returnable) => splitRefund(bill, bill.total);

const splitRefund = (bill: Returnable, total: number): Refund => {
  const offCredit = Math.min(total, bill.owed);
  return { total, offCredit, payOut: money(total - offCredit) };
};

export async function returnItems(
  db: Database, actor: Actor, saleId: number, input: { quantities: ReturnQuantities; method: RefundMethod; reason: string },
): Promise<number> {
  if (!can(actor, 'can_process_returns')) throw new Error('You are not allowed to take returns.');
  if (!input.reason.trim()) throw new Error('Enter the reason.');
  return db.write(async (tx) => {
    const bill = await getReturnable(tx, saleId);
    return saveReturn(tx, actor, saleId, bill, getRefund(bill, input.quantities), {
      ...input, notes: input.reason.trim(), type: 'return',
    });
  });
}

/**
 * Undoes a whole bill as one full refund. The sale itself stays, so closed shifts do not change.
 * The note's first words are how the desktop recognises a reverted bill.
 */
export async function revertBill(db: Database, actor: Actor, saleId: number, method: RefundMethod, reason: string): Promise<number> {
  if (!can(actor, 'can_manage_users')) throw new Error('Only an admin can revert a bill.');
  if (!reason.trim()) throw new Error('Enter the reason.');
  return db.write(async (tx) => {
    const bill = await getReturnable(tx, saleId);
    if (await tx.get('SELECT 1 AS found FROM sales_returns WHERE original_sale_id = ? AND deleted = 0', [saleId])) {
      throw new Error('This bill already has a return, so it cannot be reverted.');
    }
    return saveReturn(tx, actor, saleId, bill, getRevertRefund(bill), {
      quantities: Object.fromEntries(bill.lines.map((l) => [l.sale_item_id, l.sold])), method,
      notes: `FULL BILL REVERT. ${reason.trim()}`, type: 'sale_revert',
    });
  });
}

/** Part of a bigger step: `returnItems`, `revertBill` or an exchange. */
export async function saveReturn(
  tx: SqlDriver, actor: Actor, saleId: number, bill: Returnable, refund: Refund,
  input: { quantities: ReturnQuantities; method: RefundMethod; notes: string; type: 'return' | 'sale_revert' },
): Promise<number> {
  const shift = await requireShift(tx, actor.id);
  const lines = bill.lines.map((line) => ({ line, quantity: round6(input.quantities[line.sale_item_id] ?? 0) })).filter((l) => l.quantity !== 0);
  if (!lines.length) throw new Error('Choose what is returned.');
  for (const { line, quantity } of lines) {
    const left = round6(line.sold - line.returned);
    if (!(quantity > 0) || quantity > left) throw new Error(`${line.product_name}: ${formatQuantity(left)} can still be returned.`);
    if (line.unit === null && !Number.isInteger(quantity)) throw new Error(`${line.product_name} is returned in whole numbers.`);
  }

  const number = await nextReturnNumber(tx, bill.invoice_number);
  const uuid = randomUUID();
  const { lastInsertRowId: returnId } = await tx.run(
    `INSERT INTO sales_returns (return_number, original_sale_id, original_invoice_number, user_id, shift_id, total_refund_amount,
       return_type, notes, refund_method, cash_refund_amount, credit_refund_amount, uuid, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 'cash', ?, ?, ?, ?, ?, ?)`,
    [number, saleId, bill.invoice_number, actor.id, shift.id, refund.total, input.notes, input.method,
      input.method === 'cash' ? refund.payOut : 0, refund.offCredit, uuid, utcNow()],
  );
  for (const { line, quantity } of lines) {
    const { subtotal, tax } = lineAmounts(line, quantity);
    await tx.run(
      `INSERT INTO sales_return_items (return_id, sale_item_id, product_id, product_name, quantity, unit_price, subtotal,
         tax_class_id, tax_rate, tax_amount, unit_cost, uuid, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [returnId, line.sale_item_id, line.product_id, line.product_name, quantity, line.unit_price, subtotal, line.tax_class_id,
        line.tax_rate, tax, line.unit_cost, randomUUID(), utcNow()],
    );
    await restock(tx, actor, line, quantity, input.type, `Returned from bill ${bill.invoice_number}`);
  }
  if (refund.offCredit > 0) {
    await tx.run(
      `UPDATE credit_bills SET total_amount = ROUND(total_amount - ?1, 4), remaining_amount = ROUND(remaining_amount - ?1, 4),
         status = CASE WHEN ROUND(remaining_amount - ?1, 4) > 0 THEN status WHEN ?2 = 'sale_revert' THEN 'cancelled' ELSE 'paid' END,
         updated_at = ?3 WHERE sale_id = ?4 AND deleted = 0`,
      [refund.offCredit, input.type, utcNow(), saleId],
    );
  }
  await postRefund(tx, input.method, refund.payOut, { number, uuid, userId: actor.id });
  const whole = input.type === 'sale_revert';
  await reversePoints(tx, saleId, whole ? 1 : bill.total > 0 ? refund.total / bill.total : 0, whole);
  await logAction(tx, actor, input.type === 'return' ? 'SALE_RETURN' : 'SALE_REVERT', {
    type: 'sale', id: bill.invoice_number, details: `${number}: refund ${refund.total}. ${input.notes}`,
  });
  return returnId;
}

/** Puts the goods back into the same stock batches they were sold from. */
async function restock(tx: SqlDriver, actor: Actor, line: ReturnLine, quantity: number, type: string, reason: string) {
  const counted = await tx.get(
    `SELECT 1 AS found FROM products WHERE id = ? AND deleted = 0 AND is_unlimited = 0 AND COALESCE(has_variants, 0) = 0`, [line.product_id],
  );
  if (!counted) return; // unlimited or deleted since: there is no stock to correct
  const taken = await tx.all<{ id: number; stock_batch_id: number; quantity: number }>(
    'SELECT id, stock_batch_id, quantity FROM sale_item_batch_allocations WHERE sale_item_id = ? AND quantity > 0 ORDER BY id DESC', [line.sale_item_id],
  );
  const restore: Allocation[] = [];
  let left = quantity;
  for (const batch of taken) {
    if (left <= 0) break;
    const back = Math.min(left, batch.quantity);
    restore.push([batch.stock_batch_id, back]);
    // Used up, so a second return cannot put the same goods back again
    await tx.run('UPDATE sale_item_batch_allocations SET quantity = ROUND(quantity - ?, 6) WHERE id = ?', [back, batch.id]);
    left = round6(left - back);
  }
  const change = { productId: line.product_id, type, reason, userId: actor.id };
  if (restore.length) await changeStock(tx, { ...change, quantity: round6(quantity - left), restore });
  if (left > 0) await changeStock(tx, { ...change, quantity: left });
}

/** Uses the bill's phone prefix, so two phones never make the same number: RTN-MK7Q20261229-0001. */
async function nextReturnNumber(tx: SqlDriver, invoice: string): Promise<string> {
  const row = await tx.get<{ day: string; prefix: string | null }>(
    "SELECT strftime('%Y%m%d', 'now', 'localtime') AS day, (SELECT value FROM app_settings WHERE key = 'invoice_prefix') AS prefix",
  );
  const start = `RTN-${row!.prefix ?? invoice.slice(0, 4)}${row!.day}-`;
  const last = await tx.get<{ n: number | null }>(
    'SELECT MAX(CAST(SUBSTR(return_number, ?) AS INTEGER)) AS n FROM sales_returns WHERE SUBSTR(return_number, 1, ?) = ?',
    [start.length + 1, start.length, start],
  );
  return `${start}${String((last?.n ?? 0) + 1).padStart(4, '0')}`;
}

export interface ReturnRow { id: number; sale_id: number; return_number: string; invoice_number: string; date: string; cashier: string; notes: string; total: number }

/** Returns of a period, newest first. People who may not see reports get only their own. */
export const listReturns = (db: Database, actor: Actor, filter: { from: string; to: string; search: string }, limit = 50) =>
  db.all<ReturnRow>(
    `SELECT r.id, r.original_sale_id AS sale_id, r.return_number, r.original_invoice_number AS invoice_number, r.return_date AS date,
       COALESCE(NULLIF(u.full_name, ''), u.username, '') AS cashier, COALESCE(r.notes, '') AS notes, r.total_refund_amount AS total
     FROM sales_returns r LEFT JOIN users u ON u.id = r.user_id
     WHERE r.deleted = 0 AND (?1 IS NULL OR r.user_id = ?1) AND r.return_date >= ?2 AND r.return_date < date(?3, '+1 day')
       AND (r.return_number LIKE ?4 ESCAPE '\\' OR r.original_invoice_number LIKE ?4 ESCAPE '\\' OR r.notes LIKE ?4 ESCAPE '\\')
     ORDER BY r.id DESC LIMIT ?5`,
    [can(actor, 'can_view_reports') ? null : actor.id, filter.from, filter.to, `%${filter.search.trim().replace(/[\\%_]/g, '\\$&')}%`, limit],
  );

export interface ReturnSlip {
  id: number;
  return_number: string;
  invoice_number: string;
  date: string;
  cashier: string;
  notes: string;
  total: number;
  refund_method: string;
  /** Given back in cash, or by card or bank transfer. The rest was taken off the customer's credit. */
  pay_out: number;
  items: { product_name: string; quantity: number; unit: string; amount: number }[];
}

export async function listReturnsOfSale(db: Database, saleId: number): Promise<ReturnSlip[]> {
  const ids = await db.all<{ id: number }>('SELECT id FROM sales_returns WHERE original_sale_id = ? AND deleted = 0 ORDER BY id', [saleId]);
  return Promise.all(ids.map(({ id }) => getReturnSlip(db, id)));
}

export async function getReturnSlip(db: Database, id: number): Promise<ReturnSlip> {
  const row = await db.get<Omit<ReturnSlip, 'items'>>(
    `SELECT r.id, r.return_number, r.original_invoice_number AS invoice_number, r.return_date AS date, COALESCE(r.notes, '') AS notes,
       COALESCE(NULLIF(u.full_name, ''), u.username, '') AS cashier, r.total_refund_amount AS total,
       COALESCE(r.refund_method, 'cash') AS refund_method, r.total_refund_amount - COALESCE(r.credit_refund_amount, 0) AS pay_out
     FROM sales_returns r LEFT JOIN users u ON u.id = r.user_id WHERE r.id = ?`, [id],
  );
  if (!row) throw new Error('This return does not exist.');
  const items = await db.all<ReturnSlip['items'][number]>(
    `SELECT ri.product_name, ri.quantity, COALESCE(i.unit_label, '') AS unit, ri.subtotal + COALESCE(ri.tax_amount, 0) AS amount
     FROM sales_return_items ri LEFT JOIN sale_items i ON i.id = ri.sale_item_id WHERE ri.return_id = ? AND ri.deleted = 0 ORDER BY ri.id`, [id],
  );
  return { ...row, items };
}
