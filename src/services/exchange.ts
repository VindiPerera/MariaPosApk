import type { Database } from '@/db/database';
import { getTotals, type CartLine } from './cart';
import { can, type Actor } from './permissions';
import { getRefund, getReturnable, saveReturn, type RefundMethod, type ReturnQuantities } from './returns';
import { prepareSale, saveSale, type Payment } from './sales';
import type { Settings } from './settings';
import { toMoney } from './settlement';

export interface ExchangeInput {
  quantities: ReturnQuantities;
  reason: string;
  /** What the customer takes instead. */
  lines: CartLine[];
  /** How the customer pays when the new items cost more. */
  method: RefundMethod;
  /** Needed for a bank transfer. */
  reference: string;
}

/**
 * Takes goods back and gives other goods for them, in one step. It is saved as a return and a new bill, so stock,
 * tax, profit and the cloud stay right. The value of the returned goods pays for the new bill; in the drawer
 * the two cancel out, and only the difference is left.
 */
export async function exchangeItems(
  db: Database, actor: Actor, settings: Settings, saleId: number, input: ExchangeInput,
): Promise<{ returnId: number; saleId: number; toPay: number }> {
  if (!can(actor, 'can_process_returns')) throw new Error('You are not allowed to take returns.');
  const reason = input.reason.trim();
  if (!reason) throw new Error('Enter the reason.');
  if (!input.lines.length) throw new Error('Choose what the customer takes instead.');
  const total = getTotals(input.lines, settings).total;
  return db.write(async (tx) => {
    const bill = await getReturnable(tx, saleId);
    const refund = getRefund(bill, input.quantities);
    // Returned first, so the same goods can be given out again
    const returnId = await saveReturn(tx, actor, saleId, bill, refund, { quantities: input.quantities, method: 'cash', notes: `Exchange. ${reason}`, type: 'return' });
    const toPay = toMoney(total - refund.payOut);
    const customer = (await tx.get<{ name: string; phone: string }>(
      "SELECT CASE WHEN customer_id IS NULL THEN '' ELSE COALESCE(customer_name, '') END AS name, COALESCE(customer_phone, '') AS phone FROM sales WHERE id = ?", [saleId],
    ))!;
    const ready = await prepareSale(tx, actor, settings, {
      lines: input.lines, orderType: null, table: null, orderNumber: null, billDiscount: null, waiveCharge: false, customer,
      payment: payFor(total, refund.payOut, toPay, input),
    });
    const newSaleId = await saveSale(tx, actor, settings, ready);
    await tx.run(
      `UPDATE sales_returns SET notes = 'Exchange for bill ' || (SELECT invoice_number FROM sales WHERE id = ?1) || '. ' || ?2 WHERE id = ?3`, [newSaleId, reason, returnId],
    );
    return { returnId, saleId: newSaleId, toPay };
  });
}

function payFor(total: number, credit: number, toPay: number, { method, reference }: ExchangeInput): Payment {
  if (toPay <= 0 || method === 'cash') return { method: 'cash', received: total };
  if (method === 'bank_transfer' && !reference.trim()) throw new Error('Enter the bank transfer reference.');
  if (credit > 0) return { method: 'split_payment', amounts: { cash: credit, [method]: toPay } };
  return method === 'card' ? { method } : { method: 'bank_transfer', reference };
}
