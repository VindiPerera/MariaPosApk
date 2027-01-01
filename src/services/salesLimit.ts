/**
 * Someone who may only look at small bills (`max`: up to the limit), only at big ones (`min`: above it), or only at the
 * first bills of each day (`daily`: while that day's total stays within the limit).
 */
export interface SalesLimit { mode: 'max' | 'min' | 'daily'; limit: number }

/** Shown with every list and report that leaves bills out, so nobody takes its totals for those of the shop. */
export const PARTIAL_NOTE = 'Only part of the bills: this user has a sales limit, so these are not the totals of the shop.';

export const toSalesLimit = (mode: string | null, limit: number | null): SalesLimit | null =>
  (mode === 'max' || mode === 'min' || mode === 'daily' ? { mode, limit: Number(limit) || 0 } : null);

export const sameLimit = (a: SalesLimit | null | undefined, b: SalesLimit | null | undefined) =>
  (a?.mode ?? 'all') === (b?.mode ?? 'all') && (a?.limit ?? 0) === (b?.limit ?? 0);

/** SQL that is true for a row of `sales` this person may see. `sale` is the table's name in the query. */
export function billVisible(limit: SalesLimit | null | undefined, sale: string) {
  if (!limit) return '1';
  if (limit.mode !== 'daily') return `${sale}.total_amount ${limit.mode === 'max' ? '<=' : '>'} ${Number(limit.limit)}`;
  return `${sale}.id IN (SELECT id FROM (SELECT id, SUM(total_amount) OVER (PARTITION BY date(sale_date) ORDER BY sale_date, id ROWS UNBOUNDED PRECEDING) AS so_far
    FROM sales WHERE deleted = 0) WHERE so_far <= ${Number(limit.limit)})`;
}

/** The same for `cloud_sales`, where refunds are below zero. A day's order over several devices is not known, so `daily` shows none of them. */
export function otherBillVisible(limit: SalesLimit | null | undefined, sale: string) {
  if (!limit) return '1';
  return limit.mode === 'daily' ? '0' : `ABS(${sale}.total_amount) ${limit.mode === 'max' ? '<=' : '>'} ${Number(limit.limit)}`;
}

/**
 * What to read from in reports and lists, in place of the tables themselves, so hidden bills are left out everywhere
 * in the same way. A return is judged by its first bill. Billing, returns, stock and sync never use this: they need
 * every bill.
 */
export function visible(limit: SalesLimit | null | undefined) {
  if (!limit) return { sales: 'sales', returns: 'sales_returns', entries: 'bank_entries', cheques: 'bank_cheques' };
  const hidden = (sale: string) => `NOT (${billVisible(limit, sale)})`;
  const hiddenCheque = (c: string) => `(
    (${c}.source_type = 'sale' AND EXISTS (SELECT 1 FROM sales hs LEFT JOIN sale_payments hp ON hp.sale_id = hs.id
       WHERE (hp.uuid = ${c}.source_uuid OR hs.uuid = ${c}.source_uuid) AND ${hidden('hs')}))
    OR (${c}.source_type = 'credit_payment' AND EXISTS (SELECT 1 FROM credit_payments hp JOIN credit_bills hb ON hb.id = hp.credit_bill_id
       JOIN sales hs ON hs.id = hb.sale_id WHERE hp.uuid = ${c}.source_uuid AND ${hidden('hs')})))`;
  return {
    sales: `(SELECT * FROM sales WHERE ${billVisible(limit, 'sales')})`,
    returns: `(SELECT vr.* FROM sales_returns vr JOIN sales vs ON vs.id = vr.original_sale_id WHERE ${billVisible(limit, 'vs')})`,
    cheques: `(SELECT vc.* FROM bank_cheques vc WHERE NOT ${hiddenCheque('vc')})`,
    entries: `(SELECT ve.* FROM bank_entries ve WHERE NOT (
      (COALESCE(ve.source, '') = 'sale' AND (
        EXISTS (SELECT 1 FROM sales hs WHERE hs.uuid = ve.source_ref AND ${hidden('hs')})
        OR EXISTS (SELECT 1 FROM sales_returns hr JOIN sales hs ON hs.id = hr.original_sale_id WHERE hr.uuid = ve.source_ref AND ${hidden('hs')})))
      OR (COALESCE(ve.source, '') = 'cheque' AND EXISTS (SELECT 1 FROM bank_cheques hc WHERE hc.uuid = ve.source_ref AND ${hiddenCheque('hc')}))))`,
  };
}
export type Visible = ReturnType<typeof visible>;
