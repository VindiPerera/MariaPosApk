import type { Database } from '@/db/database';
import type { SqlValue } from '@/db/types';
import { ENTRY_TYPES, type EntryType } from './bank';
import { CHEQUE_STATUS, refreshCheques, type ChequeStatus } from './cheques';
import { listDebtors } from './customers';
import { POSTED } from './expenses';
import { formatMoney } from './money';
import { formatQuantity } from './numbers';
import { can, canOpen, type Actor } from './permissions';
import { PAYMENT_LABELS, type PaymentMethod } from './sales';
import { PARTIAL_NOTE, visible, type Visible } from './salesLimit';
import type { Settings } from './settings';
import { getShiftSummary } from './shifts';
import { toMoney } from './settlement';

export interface Period { from: string; to: string }

export type CellKind = 'text' | 'money' | 'number';
export interface Column { label: string; kind: CellKind }
export type Cell = string | number | null;
/** One table of a report. The same shape is shown on screen, printed and saved as CSV. */
export interface Table { title: string; note?: string; columns: Column[]; rows: Cell[][]; total?: Cell[]; empty?: string; /** Draws this column as bars. */ chart?: number }

const text = (label: string): Column => ({ label, kind: 'text' });
const money = (label: string): Column => ({ label, kind: 'money' });
const number = (label: string): Column => ({ label, kind: 'number' });
const sum = (rows: Cell[][], at: number) => toMoney(rows.reduce((total, r) => total + Number(r[at] ?? 0), 0));

export const REPORTS = {
  today: { title: 'Today', subtitle: 'How the shop is doing now', icon: 'speedometer-outline', dated: false },
  sales: { title: 'Sales', subtitle: 'Totals, payments, days and cashiers', icon: 'cart-outline', dated: true },
  cashiers: { title: 'Cashiers', subtitle: 'Sales, returns and payments of each person', icon: 'people-circle-outline', dated: true },
  shifts: { title: 'Shifts', subtitle: 'Sales and cash short or extra of each shift', icon: 'swap-horizontal-outline', dated: true },
  owed: { title: 'Money owed', subtitle: 'Who owes you, and what you owe suppliers', icon: 'hourglass-outline', dated: false },
  profit: { title: 'Profit and loss', subtitle: 'Sales, cost, expenses and what is left', icon: 'trending-up-outline', dated: true },
  products: { title: 'Products sold', subtitle: 'Quantity, sales and profit of each product', icon: 'cube-outline', dated: true },
  customers: { title: 'Customers', subtitle: 'Who bought the most', icon: 'people-outline', dated: true },
  tax: { title: 'Tax', subtitle: 'Tax collected at each rate', icon: 'calculator-outline', dated: true },
  expenses: { title: 'Expenses', subtitle: 'Total of each category', icon: 'wallet-outline', dated: true },
  stock: { title: 'Stock value', subtitle: 'What your stock cost and what it sells for', icon: 'layers-outline', dated: false },
  reorder: { title: 'Low stock', subtitle: 'What to buy again, and how much', icon: 'alert-circle-outline', dated: false },
  losses: { title: 'Lost stock', subtitle: 'Wastage, damage and theft', icon: 'trash-outline', dated: true },
  bank: { title: 'Bank and cash', subtitle: 'Money in and out of each account', icon: 'library-outline', dated: true },
} as const;
export type ReportKey = keyof typeof REPORTS;
export const isReportKey = (key: string): key is ReportKey => Object.hasOwn(REPORTS, key);

export const canSeeReport = (actor: Actor, key: ReportKey) => can(actor, 'can_view_reports') && (key !== 'bank' || canOpen(actor, 'can_manage_bank'));

export async function getReport(db: Database, actor: Actor, key: ReportKey, period: Period): Promise<Table[]> {
  if (!canSeeReport(actor, key)) throw new Error('You are not allowed to see this report.');
  const tables = await BUILDERS[key](db, period, visible(actor.salesLimit));
  return actor.salesLimit && !WHOLE.includes(key) ? tables.map((t, i) => (i ? t : { ...t, note: [PARTIAL_NOTE, t.note].filter(Boolean).join(' ') })) : tables;
}

/** Reports that a sales limit does not change. */
const WHOLE: ReportKey[] = ['shifts', 'owed', 'expenses', 'stock', 'reorder', 'losses'];

const during = (column: string) => `${column} >= ?1 AND ${column} < date(?2, '+1 day')`;
/** Cost when it was sold. Old lines without one use the product's cost now. */
const SOLD_COST = 'i.quantity * COALESCE(NULLIF(i.unit_cost, 0), p.cost, 0)';
const RETURNED_COST = 'i.quantity * COALESCE(i.unit_cost, p.cost, 0)';
const method = (key: string) => PAYMENT_LABELS[key as PaymentMethod] ?? key;

const BUILDERS: Record<ReportKey, (db: Database, period: Period, v: Visible) => Promise<Table[]>> = {
  async sales(db, { from, to }, v) {
    const p = [from, to];
    const [totals, returns, payments, days, cashiers] = await Promise.all([
      db.get<{ bills: number; total: number; tax: number; discount: number; charges: number; extras: number }>(
        `SELECT COUNT(*) AS bills, COALESCE(SUM(total_amount), 0) AS total, COALESCE(SUM(tax_amount), 0) AS tax, COALESCE(SUM(discount_amount), 0) AS discount,
           COALESCE(SUM(COALESCE(service_charge_amount, 0) + COALESCE(delivery_charge_amount, 0) + COALESCE(takeaway_charge_amount, 0)), 0) AS charges,
           COALESCE(SUM(COALESCE(packing_charge_amount, 0) + COALESCE(others_charge_amount, 0)), 0) AS extras
         FROM ${v.sales} WHERE deleted = 0 AND ${during('sale_date')}`, p),
      db.get<{ count: number; total: number }>(
        `SELECT COUNT(*) AS count, COALESCE(SUM(total_refund_amount), 0) AS total FROM ${v.returns} WHERE deleted = 0 AND return_type = 'cash' AND ${during('return_date')}`, p),
      db.all<{ method: string; bills: number; total: number }>(
        `SELECT p.payment_method AS method, COUNT(DISTINCT s.id) AS bills, SUM(p.amount) AS total FROM sale_payments p JOIN ${v.sales} s ON s.id = p.sale_id
         WHERE s.deleted = 0 AND ${during('s.sale_date')} GROUP BY p.payment_method ORDER BY total DESC`, p),
      db.all<{ day: string; bills: number; total: number; returned: number }>(
        `SELECT day, SUM(bills) AS bills, SUM(total) AS total, SUM(returned) AS returned FROM (
           SELECT date(sale_date) AS day, 1 AS bills, total_amount AS total, 0 AS returned FROM ${v.sales} WHERE deleted = 0 AND ${during('sale_date')}
           UNION ALL SELECT date(return_date), 0, 0, total_refund_amount FROM ${v.returns} WHERE deleted = 0 AND return_type = 'cash' AND ${during('return_date')})
         GROUP BY day ORDER BY day DESC`, p),
      db.all<{ name: string; bills: number; total: number }>(
        `SELECT COALESCE(NULLIF(u.full_name, ''), u.username, '') AS name, COUNT(*) AS bills, SUM(s.total_amount) AS total
         FROM ${v.sales} s LEFT JOIN users u ON u.id = s.user_id WHERE s.deleted = 0 AND ${during('s.sale_date')} GROUP BY s.user_id ORDER BY total DESC`, p),
    ]);
    const t = totals!;
    const r = returns!;
    return [
      { title: 'Summary', columns: [text(''), money('Amount')], rows: [
        [`Sales (${t.bills} bills)`, t.total], [`Returns (${r.count})`, -r.total],
        ...(t.charges ? [['Service, delivery and takeaway charges, included', t.charges]] : []),
        ...(t.extras ? [['Table Bill and Counter Bill, not in sales', t.extras]] : []),
        ['Tax included', t.tax], ['Discounts given', t.discount], ['Average bill', t.bills ? t.total / t.bills : 0],
      ], total: ['Net sales', toMoney(t.total - r.total)] },
      { title: 'How bills were paid', chart: 2, columns: [text('Method'), number('Bills'), money('Amount')], rows: payments.map((x) => [method(x.method), x.bills, x.total]) },
      { title: 'Each day', chart: 4, columns: [text('Day'), number('Bills'), money('Sales'), money('Returns'), money('Net')],
        rows: days.map((d) => [d.day, d.bills, d.total, -d.returned, toMoney(d.total - d.returned)]) },
      { title: 'Each cashier', columns: [text('Cashier'), number('Bills'), money('Sales')], rows: cashiers.map((c) => [c.name, c.bills, c.total]) },
    ];
  },

  async today(db, _, v) {
    const { day, week } = (await db.get<{ day: string; week: string }>("SELECT date('now', 'localtime') AS day, date('now', 'localtime', '-6 days') AS week"))!;
    const [sums, stock, days, best] = await Promise.all([
      db.get<{ bills: number; sales: number; returns: number; expenses: number }>(
        `SELECT (SELECT COUNT(*) FROM ${v.sales} WHERE deleted = 0 AND ${during('sale_date')}) AS bills,
           (SELECT COALESCE(SUM(total_amount), 0) FROM ${v.sales} WHERE deleted = 0 AND ${during('sale_date')}) AS sales,
           (SELECT COALESCE(SUM(total_refund_amount), 0) FROM ${v.returns} WHERE deleted = 0 AND return_type = 'cash' AND ${during('return_date')}) AS returns,
           (SELECT COALESCE(SUM(e.amount), 0) FROM expenses e WHERE ${POSTED} AND ${during('e.expense_date')}) AS expenses`, [day, day]),
      db.get<{ products: number; low: number; users: number }>(
        `SELECT (SELECT COUNT(*) FROM products WHERE is_active = 1 AND deleted = 0 AND parent_id IS NULL) AS products,
           (SELECT COUNT(*) FROM products WHERE stock_quantity <= min_stock_level AND is_active = 1 AND deleted = 0 AND is_unlimited = 0 AND COALESCE(has_variants, 0) = 0) AS low,
           (SELECT COUNT(*) FROM users WHERE is_active = 1 AND deleted = 0) AS users`),
      db.all<{ day: string; bills: number; total: number }>(
        `SELECT date(sale_date) AS day, COUNT(*) AS bills, SUM(total_amount) AS total FROM ${v.sales} WHERE deleted = 0 AND ${during('sale_date')} GROUP BY 1 ORDER BY 1 DESC`, [week, day]),
      db.all<{ name: string; quantity: number; sales: number }>(
        `SELECT p.name, SUM(i.quantity) AS quantity, SUM(i.subtotal) AS sales FROM sale_items i JOIN ${v.sales} s ON s.id = i.sale_id JOIN products p ON p.id = i.product_id
         WHERE s.deleted = 0 AND i.deleted = 0 AND ${during('s.sale_date')} GROUP BY p.id ORDER BY sales DESC LIMIT 10`, [day, day]),
    ]);
    const s = sums!;
    return [
      { title: 'Today', columns: [text(''), money('Amount')], rows: [[`Sales (${s.bills} bills)`, s.sales], ['Returns', -s.returns], ['Expenses', -s.expenses]],
        total: ['Left', toMoney(s.sales - s.returns - s.expenses)] },
      { title: 'Last 7 days', chart: 2, columns: [text('Day'), number('Bills'), money('Sales')], rows: days.map((d) => [d.day, d.bills, d.total]), empty: 'No sales yet.' },
      { title: 'Best products today', chart: 2, columns: [text('Product'), number('Quantity'), money('Sales')], rows: best.map((b) => [b.name, b.quantity, toMoney(b.sales)]), empty: 'No sales yet.' },
      { title: 'Shop', columns: [text(''), number('Count')], rows: [['Products', stock!.products], ['Low on stock', stock!.low], ['Users', stock!.users]] },
    ];
  },

  async cashiers(db, { from, to }, v) {
    const rows = await db.all<{ name: string; bills: number; sales: number; discount: number; returns: number; cash: number; card: number; transfer: number; cheque: number; credit: number }>(
      `WITH paid AS (SELECT s.user_id, p.payment_method AS method, SUM(p.amount) AS amount FROM sale_payments p JOIN ${v.sales} s ON s.id = p.sale_id
           WHERE s.deleted = 0 AND ${during('s.sale_date')} GROUP BY 1, 2),
         sold AS (SELECT user_id, COUNT(*) AS bills, SUM(total_amount) AS sales, SUM(COALESCE(discount_amount, 0)) AS discount FROM ${v.sales} WHERE deleted = 0 AND ${during('sale_date')} GROUP BY 1),
         back AS (SELECT user_id, SUM(total_refund_amount) AS returns FROM ${v.returns} WHERE deleted = 0 AND return_type = 'cash' AND ${during('return_date')} GROUP BY 1)
       SELECT COALESCE(NULLIF(u.full_name, ''), u.username) AS name, COALESCE(sold.bills, 0) AS bills, COALESCE(sold.sales, 0) AS sales, COALESCE(sold.discount, 0) AS discount,
         COALESCE(back.returns, 0) AS returns, ${[['cash', 'cash'], ['card', 'card'], ['bank_transfer', 'transfer'], ['cheque', 'cheque'], ['credit', 'credit']].map(([m, name]) =>
           `COALESCE((SELECT amount FROM paid WHERE user_id = u.id AND method = '${m}'), 0) AS ${name}`).join(', ')}
       FROM users u LEFT JOIN sold ON sold.user_id = u.id LEFT JOIN back ON back.user_id = u.id
       WHERE sold.user_id IS NOT NULL OR back.user_id IS NOT NULL ORDER BY sales DESC`, [from, to],
    );
    const items = rows.map((r) => [r.name, r.bills, toMoney(r.discount), -toMoney(r.returns), toMoney(r.sales)]);
    const ways = rows.map((r) => [r.name, toMoney(r.cash), toMoney(r.card), toMoney(r.transfer), toMoney(r.cheque), toMoney(r.credit)]);
    return [
      { title: 'Cashiers', chart: 4, columns: [text('Cashier'), number('Bills'), money('Discounts'), money('Returns taken'), money('Sales')], rows: items,
        total: ['Total', null, sum(items, 2), sum(items, 3), sum(items, 4)] },
      { title: 'How they were paid', columns: [text('Cashier'), money('Cash'), money('Card'), money('Bank transfer'), money('Cheque'), money('Credit')], rows: ways },
    ];
  },

  async shifts(db, { from, to }) {
    const ids = await db.all<{ id: number }>(`SELECT id FROM shifts WHERE deleted = 0 AND status = 'closed' AND ${during('start_time')} ORDER BY id DESC`, [from, to]);
    const shifts = [];
    for (const { id } of ids) shifts.push(await getShiftSummary(db, id));
    const people = new Map<string, [number, number, number]>();
    for (const s of shifts) {
      const p = people.get(s.cashier) ?? [0, 0, 0];
      people.set(s.cashier, [p[0] + 1, p[1] + s.net_sales, p[2] + (s.difference ?? 0)]);
    }
    return [
      { title: 'Cashiers', note: 'Below 0 is cash that was short.', columns: [text('Cashier'), number('Shifts'), money('Net sales'), money('Short or extra')],
        rows: [...people].map(([name, [count, sales, difference]]) => [name, count, toMoney(sales), toMoney(difference)]), empty: 'No shift ended in these days.' },
      { title: 'Every shift', columns: [text('Shift'), text('Cashier'), text('End'), money('Net sales'), money('Cash expected'), money('Cash counted'), money('Short or extra')],
        rows: shifts.map((s) => [s.start_time.slice(0, 16), s.cashier, (s.end_time ?? '').slice(0, 16), s.net_sales, s.expected_cash, s.counted, s.difference]) },
    ];
  },

  async owed(db) {
    const [customers, suppliers] = await Promise.all([
      listDebtors(db),
      db.all<{ name: string; phone: string; bills: number; total: number; paid: number; owed: number }>(
        `SELECT s.name, COALESCE(s.phone, '') AS phone, COUNT(*) AS bills, SUM(b.total_amount) AS total, SUM(b.paid_amount) AS paid, SUM(b.remaining_amount) AS owed
         FROM supplier_credit_bills b JOIN suppliers s ON s.id = b.supplier_id WHERE b.deleted = 0 AND b.remaining_amount > 0 GROUP BY s.id ORDER BY owed DESC`),
    ]);
    const theirs = customers.map((c) => [c.name, c.phone ?? '', c.bills, c.since.slice(0, 10), toMoney(c.owed)]);
    const yours = suppliers.map((s) => [s.name, s.phone, s.bills, toMoney(s.total), toMoney(s.paid), toMoney(s.owed)]);
    return [
      { title: 'Customers owe you', columns: [text('Customer'), text('Phone'), number('Bills'), text('Since'), money('Owes')], rows: theirs,
        total: ['Total', null, null, null, sum(theirs, 4)], empty: 'Nobody owes you money.' },
      { title: 'You owe suppliers', columns: [text('Supplier'), text('Phone'), number('Deliveries'), money('Total'), money('Paid'), money('You owe')], rows: yours,
        total: ['Total', null, null, sum(yours, 3), sum(yours, 4), sum(yours, 5)], empty: 'You owe nothing.' },
    ];
  },

  async profit(db, period, v) {
    const f = await getProfit(db, period, v);
    return [
      { title: 'Profit and loss', note: 'Tax is left out, because it is not your money.', columns: [text(''), money('Amount')], rows: [
        ['Sales without tax', f.sales], ['Returns without tax', -f.returns], ['Cost of goods sold', -f.cost], ['Gross profit', f.gross],
        ['Expenses', -f.expenses], ...(f.interest ? [['Bank interest', f.interest]] : []), ...(f.charges ? [['Bank charges', -f.charges]] : []),
      ], total: [f.net < 0 ? 'Net loss' : 'Net profit', f.net] },
      { title: 'Expenses by category', columns: [text('Category'), money('Amount')], rows: await expensesByCategory(db, period), empty: 'No expenses.' },
    ];
  },

  async products(db, { from, to }, v) {
    const rows = await db.all<{ name: string; category: string; quantity: number; sales: number; cost: number }>(
      `WITH moved AS (
         SELECT i.product_id, i.quantity, i.subtotal, ${SOLD_COST} AS cost FROM sale_items i JOIN ${v.sales} s ON s.id = i.sale_id
           LEFT JOIN products p ON p.id = i.product_id WHERE s.deleted = 0 AND i.deleted = 0 AND ${during('s.sale_date')}
         UNION ALL
         SELECT i.product_id, -i.quantity, -i.subtotal, -${RETURNED_COST} FROM sales_return_items i JOIN ${v.returns} r ON r.id = i.return_id
           LEFT JOIN products p ON p.id = i.product_id WHERE r.deleted = 0 AND i.deleted = 0 AND ${during('r.return_date')})
       SELECT p.name, COALESCE(c.name, 'No category') AS category, SUM(m.quantity) AS quantity, SUM(m.subtotal) AS sales, SUM(m.cost) AS cost
       FROM moved m JOIN products p ON p.id = m.product_id LEFT JOIN products main ON main.id = p.parent_id
         LEFT JOIN categories c ON c.id = COALESCE(main.category_id, p.category_id)
       GROUP BY m.product_id ORDER BY quantity DESC, p.name`, [from, to],
    );
    const groups = new Map<string, [number, number, number]>();
    for (const r of rows) {
      const g = groups.get(r.category) ?? [0, 0, 0];
      groups.set(r.category, [g[0] + r.quantity, g[1] + r.sales, g[2] + r.cost]);
    }
    const byCategory = [...groups].map(([name, [quantity, sales, cost]]) => [name, quantity, toMoney(sales), toMoney(sales - cost)]).sort((a, b) => Number(b[2]) - Number(a[2]));
    const items = rows.map((r) => [r.name, r.quantity, toMoney(r.sales), toMoney(r.cost), toMoney(r.sales - r.cost)]);
    return [
      { title: 'Categories', chart: 2, columns: [text('Category'), number('Quantity'), money('Sales'), money('Profit')], rows: byCategory },
      { title: 'Products', note: 'After returns and item discounts, without tax. Discounts on a whole bill are not taken off here.',
        columns: [text('Product'), number('Quantity'), money('Sales'), money('Cost'), money('Profit')], rows: items,
        total: ['Total', null, sum(items, 2), sum(items, 3), sum(items, 4)] },
    ];
  },

  async customers(db, { from, to }, v) {
    const rows = await db.all<{ name: string; phone: string; bills: number; total: number; returned: number; owed: number }>(
      `WITH moved AS (
         SELECT customer_id, 1 AS bills, total_amount AS total, 0 AS returned FROM ${v.sales} WHERE deleted = 0 AND customer_id IS NOT NULL AND ${during('sale_date')}
         UNION ALL SELECT s.customer_id, 0, 0, r.total_refund_amount FROM ${v.returns} r JOIN ${v.sales} s ON s.id = r.original_sale_id
           WHERE r.deleted = 0 AND s.customer_id IS NOT NULL AND ${during('r.return_date')})
       SELECT c.name, COALESCE(c.phone, '') AS phone, SUM(m.bills) AS bills, SUM(m.total) AS total, SUM(m.returned) AS returned,
         (SELECT COALESCE(SUM(remaining_amount), 0) FROM credit_bills WHERE customer_id = c.id AND deleted = 0) AS owed
       FROM moved m JOIN customers c ON c.id = m.customer_id GROUP BY c.id ORDER BY total - returned DESC`, [from, to],
    );
    return [{ title: 'Customers', columns: [text('Customer'), text('Phone'), number('Bills'), money('Bought'), money('Owes now')],
      rows: rows.map((r) => [r.name, r.phone, r.bills, toMoney(r.total - r.returned), r.owed]), empty: 'No bills with a customer name.' }];
  },

  async tax(db, { from, to }, v) {
    const rows = await db.all<{ name: string; rate: number; taxable: number; tax: number }>(
      `WITH moved AS (
         SELECT i.tax_class_id AS id, COALESCE(i.tax_rate, 0) AS rate, i.subtotal, COALESCE(i.tax_amount, 0) AS tax FROM sale_items i JOIN ${v.sales} s ON s.id = i.sale_id
           WHERE s.deleted = 0 AND i.deleted = 0 AND ${during('s.sale_date')}
         UNION ALL SELECT i.tax_class_id, COALESCE(i.tax_rate, 0), -i.subtotal, -COALESCE(i.tax_amount, 0) FROM sales_return_items i JOIN ${v.returns} r ON r.id = i.return_id
           WHERE r.deleted = 0 AND i.deleted = 0 AND ${during('r.return_date')})
       SELECT COALESCE(t.name, 'No tax') AS name, m.rate, SUM(m.subtotal) AS taxable, SUM(m.tax) AS tax
       FROM moved m LEFT JOIN tax_classes t ON t.id = m.id GROUP BY COALESCE(t.name, 'No tax'), m.rate ORDER BY tax DESC`, [from, to],
    );
    const items = rows.map((r) => [`${r.name} ${r.rate}%`, toMoney(r.taxable), toMoney(r.tax)]);
    return [{ title: 'Tax', note: 'After returns.', columns: [text('Tax'), money('Sales before tax'), money('Tax collected')], rows: items,
      total: ['Total', sum(items, 1), sum(items, 2)] }];
  },

  async expenses(db, period) {
    const rows = await expensesByCategory(db, period);
    const list = await db.all<{ day: string; name: string; category: string; amount: number }>(
      `SELECT date(e.expense_date) AS day, e.description AS name, COALESCE(c.name, 'No category') AS category, e.amount FROM expenses e
         LEFT JOIN expense_categories c ON c.id = e.category_id WHERE ${POSTED} AND ${during('e.expense_date')} ORDER BY e.expense_date DESC, e.id DESC`, [period.from, period.to],
    );
    return [
      { title: 'Categories', chart: 1, columns: [text('Category'), money('Amount')], rows, total: ['Total', sum(rows, 1)] },
      { title: 'Every expense', columns: [text('Expense'), text('Day'), text('Category'), money('Amount')], rows: list.map((e) => [e.name, e.day, e.category, e.amount]) },
    ];
  },

  async stock(db) {
    const rows = await db.all<{ name: string; quantity: number; unit: string; cost: number; retail: number }>(
      `SELECT p.name, p.stock_quantity AS quantity, CASE WHEN p.product_type = 'unit' THEN COALESCE(p.unit, '') ELSE '' END AS unit,
         COALESCE(b.cost, p.stock_quantity * COALESCE(p.cost, 0)) AS cost, COALESCE(b.retail, p.stock_quantity * p.price) AS retail
       FROM products p LEFT JOIN (
         SELECT b.product_id, SUM(b.quantity_remaining * COALESCE(NULLIF(b.unit_cost, 0), x.cost, 0)) AS cost,
           SUM(b.quantity_remaining * COALESCE(NULLIF(b.unit_price, 0), x.price)) AS retail
         FROM stock_batches b JOIN products x ON x.id = b.product_id WHERE b.deleted = 0 AND b.quantity_remaining > 0 GROUP BY b.product_id) b ON b.product_id = p.id
       WHERE p.is_active = 1 AND p.deleted = 0 AND p.is_unlimited = 0 AND COALESCE(p.has_variants, 0) = 0 AND p.stock_quantity > 0
       ORDER BY cost DESC, p.name`,
    );
    const items = rows.map((r) => [r.name, `${formatQuantity(r.quantity)} ${r.unit}`.trim(), toMoney(r.cost), toMoney(r.retail)]);
    return [{ title: 'Stock now', note: `${rows.length} product(s) in stock. Unlimited products are not counted.`,
      columns: [text('Product'), text('Stock'), money('Cost value'), money('Selling value')], rows: items, total: ['Total', null, sum(items, 2), sum(items, 3)] }];
  },

  async reorder(db) {
    // As on the desktop: enough for 14 days, going by the sales of the last 30
    const rows = await db.all<{ name: string; stock: number; minimum: number; sold: number; supplier: string }>(
      `SELECT p.name, p.stock_quantity AS stock, COALESCE(p.min_stock_level, 0) AS minimum, COALESCE(t.sold, 0) AS sold,
         COALESCE((SELECT s.name FROM product_suppliers l JOIN suppliers s ON s.id = l.supplier_id WHERE l.product_id = p.id AND l.deleted = 0 AND s.deleted = 0
           ORDER BY l.is_primary DESC LIMIT 1), '') AS supplier
       FROM products p LEFT JOIN (SELECT i.product_id, SUM(i.quantity) AS sold FROM sale_items i JOIN sales s ON s.id = i.sale_id
         WHERE s.deleted = 0 AND i.deleted = 0 AND s.sale_date >= datetime('now', 'localtime', '-30 days') GROUP BY i.product_id) t ON t.product_id = p.id
       WHERE p.stock_quantity <= p.min_stock_level AND p.is_active = 1 AND p.deleted = 0 AND p.is_unlimited = 0 AND COALESCE(p.has_variants, 0) = 0
       ORDER BY sold DESC, p.stock_quantity, p.name`,
    );
    return [{ title: 'Low stock', note: 'The quantity to buy covers 14 days, going by the last 30 days of sales.', empty: 'Nothing is low.',
      columns: [text('Product'), text('Supplier'), number('In stock'), number('Minimum'), number('Sold in 30 days'), number('Buy')],
      rows: rows.map((r) => [r.name, r.supplier, r.stock, r.minimum, r.sold, Math.max(Math.ceil((r.sold / 30) * 14 - r.stock), 0)]) }];
  },

  async losses(db, { from, to }) {
    const rows = await db.all<{ name: string; type: string; quantity: number; cost: number }>(
      `SELECT p.name, h.change_type AS type, SUM(-h.quantity_change) AS quantity, SUM(-h.quantity_change * COALESCE(p.cost, 0)) AS cost
       FROM stock_history h JOIN products p ON p.id = h.product_id
       WHERE h.deleted = 0 AND h.change_type IN ('wastage', 'damage', 'theft') AND ${during('h.created_at')}
       GROUP BY p.id, h.change_type HAVING ABS(SUM(h.quantity_change)) > 0.0001 ORDER BY cost DESC`, [from, to],
    );
    const items = rows.map((r) => [r.name, r.type[0].toUpperCase() + r.type.slice(1), r.quantity, toMoney(r.cost)]);
    return [{ title: 'Lost stock', note: 'Worked out with the product cost now. It is not part of the profit report.',
      columns: [text('Product'), text('Why'), number('Quantity'), money('Cost')], rows: items, total: ['Total', null, null, sum(items, 3)], empty: 'No stock was lost.' }];
  },

  async bank(db, { from, to }, v) {
    await refreshCheques(db);
    const p: SqlValue[] = [from, to];
    const inside = during('e.entry_date');
    const [accounts, types, cheques] = await Promise.all([
      db.all<{ name: string; opening: number; money_in: number; money_out: number }>(
        `SELECT a.name, COALESCE(a.opening_balance, 0) + COALESCE(SUM(CASE WHEN e.entry_date < ?1 THEN CASE WHEN e.direction = 'credit' THEN e.amount ELSE -e.amount END END), 0) AS opening,
           COALESCE(SUM(CASE WHEN ${inside} AND e.direction = 'credit' THEN e.amount END), 0) AS money_in,
           COALESCE(SUM(CASE WHEN ${inside} AND e.direction = 'debit' THEN e.amount END), 0) AS money_out
         FROM bank_accounts a LEFT JOIN ${v.entries} e ON e.account_id = a.id AND e.deleted = 0 WHERE a.deleted = 0
         GROUP BY a.id ORDER BY a.is_system DESC, a.name COLLATE NOCASE`, p),
      db.all<{ type: string; count: number; amount: number }>(
        `SELECT entry_type AS type, COUNT(*) AS count, SUM(CASE WHEN direction = 'credit' THEN amount ELSE -amount END) AS amount FROM ${v.entries} e
         WHERE deleted = 0 AND ${inside} GROUP BY entry_type ORDER BY entry_type`, p),
      db.all<{ direction: string; status: ChequeStatus; count: number; amount: number }>(
        `SELECT direction, status, COUNT(*) AS count, SUM(amount) AS amount FROM ${v.cheques} WHERE deleted = 0 AND cheque_date BETWEEN ?1 AND ?2
         GROUP BY direction, status ORDER BY direction DESC, status`, p),
    ]);
    const items = accounts.map((a) => [a.name, toMoney(a.opening), toMoney(a.money_in), -toMoney(a.money_out), toMoney(a.opening + a.money_in - a.money_out)]);
    return [
      { title: 'Accounts', columns: [text('Account'), money('At the start'), money('In'), money('Out'), money('At the end')], rows: items,
        total: ['Total', sum(items, 1), sum(items, 2), sum(items, 3), sum(items, 4)] },
      { title: 'Kinds of entries', columns: [text('Entry'), number('Count'), money('Amount')], rows: types.map((t) => [ENTRY_TYPES[t.type as EntryType]?.label ?? t.type, t.count, t.amount]) },
      { title: 'Cheques', note: 'By the date on the cheque.', columns: [text('Cheques'), number('Count'), money('Amount')], empty: 'No cheques.',
        rows: cheques.map((c) => [`${c.direction === 'received' ? 'Received' : 'Issued'}: ${CHEQUE_STATUS[c.status]}`, c.count, c.amount]) },
    ];
  },
};

const expensesByCategory = async (db: Database, { from, to }: Period): Promise<Cell[][]> =>
  (await db.all<{ name: string; total: number }>(
    `SELECT COALESCE(c.name, 'No category') AS name, SUM(e.amount) AS total FROM expenses e LEFT JOIN expense_categories c ON c.id = e.category_id
     WHERE ${POSTED} AND ${during('e.expense_date')} GROUP BY e.category_id ORDER BY total DESC`, [from, to],
  )).map((r) => [r.name, toMoney(r.total)]);

export interface Profit { sales: number; returns: number; cost: number; gross: number; expenses: number; interest: number; charges: number; net: number }

/** As on the desktop, except that a loss is shown as a loss instead of 0. */
export async function getProfit(db: Database, { from, to }: Period, v: Visible = visible(null)): Promise<Profit> {
  const row = await db.get<Omit<Profit, 'gross' | 'net'>>(
    `SELECT
       (SELECT COALESCE(SUM(total_amount - COALESCE(tax_amount, 0)), 0) FROM ${v.sales} WHERE deleted = 0 AND ${during('sale_date')}) AS sales,
       (SELECT COALESCE(SUM(total_refund_amount), 0) FROM ${v.returns} WHERE deleted = 0 AND return_type = 'cash' AND ${during('return_date')})
         - (SELECT COALESCE(SUM(i.tax_amount), 0) FROM sales_return_items i JOIN ${v.returns} r ON r.id = i.return_id
             WHERE r.deleted = 0 AND i.deleted = 0 AND r.return_type = 'cash' AND ${during('r.return_date')}) AS returns,
       (SELECT COALESCE(SUM(${SOLD_COST}), 0) FROM sale_items i JOIN ${v.sales} s ON s.id = i.sale_id LEFT JOIN products p ON p.id = i.product_id
          WHERE s.deleted = 0 AND i.deleted = 0 AND ${during('s.sale_date')})
         - (SELECT COALESCE(SUM(${RETURNED_COST}), 0) FROM sales_return_items i JOIN ${v.returns} r ON r.id = i.return_id LEFT JOIN products p ON p.id = i.product_id
             WHERE r.deleted = 0 AND i.deleted = 0 AND ${during('r.return_date')}) AS cost,
       (SELECT COALESCE(SUM(e.amount), 0) FROM expenses e WHERE ${POSTED} AND ${during('e.expense_date')}) AS expenses,
       (SELECT COALESCE(SUM(amount), 0) FROM ${v.entries} WHERE deleted = 0 AND entry_type = 'interest' AND ${during('entry_date')}) AS interest,
       (SELECT COALESCE(SUM(amount), 0) FROM ${v.entries} WHERE deleted = 0 AND entry_type = 'bank_charge' AND ${during('entry_date')}) AS charges`, [from, to],
  );
  const r = Object.fromEntries(Object.entries(row!).map(([key, value]) => [key, toMoney(value as number)])) as unknown as Omit<Profit, 'gross' | 'net'>;
  const gross = toMoney(r.sales - r.returns - r.cost);
  return { ...r, gross, net: toMoney(gross - r.expenses + r.interest - r.charges) };
}

export function formatCell(value: Cell, kind: CellKind, settings: Settings): string {
  if (value === null) return '';
  if (typeof value === 'string') return value;
  return kind === 'money' ? formatMoney(value, settings) : formatQuantity(value);
}

/** For Excel or Google Sheets. */
export function reportCsv(title: string, tables: Table[]): string {
  const cell = (value: Cell) => {
    if (typeof value === 'number') return String(Math.round(value * 1000) / 1000);
    // A name that starts like a formula must not run when the file is opened
    const safe = /^[=+\-@\t\r]/.test(value ?? '') ? `'${value}` : value ?? '';
    return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  const line = (cells: Cell[]) => cells.map(cell).join(',');
  return `\uFEFF${[line([title]), ...tables.flatMap((t) => ['', line([t.title]), ...(t.note?.startsWith(PARTIAL_NOTE) ? [line([PARTIAL_NOTE])] : []), line(t.columns.map((c) => c.label)), ...t.rows.map(line), ...(t.total ? [line(t.total)] : [])])].join('\r\n')}\r\n`;
}
