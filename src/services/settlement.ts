import type { Actor } from './permissions';
import type { SqlDriver } from '@/db/types';
import { addTillEntryIn } from './shifts';

/** Ways to settle a debt. Credit is not one of them. */
export const SETTLE_METHODS = [
  { value: 'cash', label: 'Cash' }, { value: 'card', label: 'Card' }, { value: 'bank_transfer', label: 'Bank transfer' }, { value: 'cheque', label: 'Cheque' },
] as const;
export type SettleMethod = (typeof SETTLE_METHODS)[number]['value'];

export const toMoney = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;
export const isDay = (text: string) => {
  const date = new Date(`${text}T00:00:00Z`);
  return /^\d{4}-\d{2}-\d{2}$/.test(text) && !Number.isNaN(date.getTime()) && date.toISOString().startsWith(text);
};

export interface SettlePart { method: SettleMethod; amount: number }

/** One way to pay, or the parts of a split payment. */
export function settleParts(input: { amount: number; method: SettleMethod; split?: SettlePart[] }): SettlePart[] {
  if (!input.split) return [{ method: input.method, amount: input.amount }];
  const parts = input.split.filter((p) => p.amount !== 0);
  if (!parts.length || parts.some((p) => !(p.amount > 0))) throw new Error('Enter the amounts of the split payment.');
  return parts;
}

/** Shares one payment over several bills, in the order given. */
export function allocate(bills: { id: number; remaining: number }[], amount: number): { id: number; amount: number }[] {
  const owed = toMoney(bills.reduce((sum, b) => sum + b.remaining, 0));
  if (!(amount > 0)) throw new Error('Enter an amount greater than 0.');
  if (toMoney(amount) > owed) throw new Error(`The amount is more than what is owed (${owed.toFixed(2)}).`);
  let left = toMoney(amount);
  return bills.flatMap(({ id, remaining }) => {
    const part = Math.min(left, toMoney(remaining));
    left = toMoney(left - part);
    return part > 0 ? [{ id, amount: part }] : [];
  });
}

/** Adds a payment to a bill row. The customer and supplier tables have the same columns. */
export const settleSql = (table: 'credit_bills' | 'supplier_credit_bills') =>
  `UPDATE ${table} SET paid_amount = ROUND(paid_amount + ?1, 2), remaining_amount = ROUND(remaining_amount - ?1, 2),
     status = CASE WHEN ROUND(remaining_amount - ?1, 2) > 0 THEN 'partial' ELSE 'paid' END, updated_at = ?2 WHERE id = ?3`;

/** When a supplier is paid with cash from the drawer, the drawer must show it. */
export const takeFromDrawer = (tx: SqlDriver, actor: Actor, amount: number, supplier: string) =>
  addTillEntryIn(tx, actor, 'Cash Out', amount, `Paid supplier ${supplier}`);
