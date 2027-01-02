import type { SqlDriver } from '@/db/types';
import { getShiftSummary } from '../shifts';
import { hasOwnSms } from '../smsMessages';

export type Row = Record<string, unknown>;
export type Payload = Record<string, unknown>;

/** Default rows carry this date, so they never replace a row someone edited. */
export const SEED_TIME = '2000-01-01T00:00:00';
/** Rows in one request. The server refuses very large ones. */
const ROUND_SIZE = 400;
export const ADJUSTMENTS = "('manual_addition', 'manual_removal', 'wastage', 'damage', 'theft')";

/** What a returned item cost when it was sold. */
const RETURN_COST = `COALESCE(ri.unit_cost,
  (SELECT SUM(si.quantity * CASE WHEN COALESCE(si.unit_cost, 0) > 0 THEN si.unit_cost ELSE p.cost END) / NULLIF(SUM(si.quantity), 0)
   FROM sale_items si WHERE si.sale_id = r.original_sale_id AND si.product_id = ri.product_id), p.cost, 0)`;

/** Same fields as the desktop. Returns go up as sales below zero, so the cloud's totals come out right. */
const SALES = `
  SELECT s.invoice_number, s.sale_date, u.username AS cashier, s.total_amount, s.payment_method,
    CASE WHEN s.payment_method = 'credit' THEN COALESCE(b.paid_amount, 0) ELSE s.total_amount END AS actual_paid,
    CASE WHEN s.payment_method = 'credit' THEN COALESCE(b.remaining_amount, s.total_amount) ELSE COALESCE(s.balance, 0) END AS actual_remaining,
    (SELECT COALESCE(SUM(i.quantity * CASE WHEN COALESCE(i.unit_cost, 0) > 0 THEN i.unit_cost ELSE COALESCE(p.cost, 0) END), 0)
     FROM sale_items i JOIN products p ON p.id = i.product_id WHERE i.sale_id = s.id) AS cost_amount,
    (SELECT GROUP_CONCAT(printf('%g x %s  %.2f', i.quantity, i.product_name, i.subtotal), char(10)) FROM sale_items i WHERE i.sale_id = s.id) AS items_summary,
    COALESCE(s.tax_amount, 0) AS tax_amount, s.customer_name, s.customer_phone, COALESCE(s.discount_amount, 0) AS discount_amount,
    s.sale_date < datetime('now', 'localtime', '-1 day') OR EXISTS (SELECT 1 FROM sms_log WHERE ref = 'bill:' || s.invoice_number)
      OR EXISTS (SELECT 1 FROM sms_pending WHERE ref = 'bill:' || s.invoice_number) AS no_sms
  FROM sales s LEFT JOIN users u ON u.id = s.user_id LEFT JOIN credit_bills b ON b.sale_id = s.id AND b.deleted = 0
  WHERE s.deleted = 0 AND (s.updated_at >= ?1 OR b.updated_at >= ?1)
  UNION ALL
  SELECT r.return_number, r.return_date, u.username, -r.total_refund_amount, 'cash_return', -r.total_refund_amount, 0,
    -(SELECT COALESCE(SUM(ri.quantity * ${RETURN_COST}), 0) FROM sales_return_items ri JOIN products p ON p.id = ri.product_id WHERE ri.return_id = r.id),
    NULL, -(SELECT COALESCE(SUM(ri.tax_amount), 0) FROM sales_return_items ri WHERE ri.return_id = r.id), NULL, NULL, 0, 0
  FROM sales_returns r LEFT JOIN users u ON u.id = r.user_id
  WHERE r.return_type = 'cash' AND r.deleted = 0 AND r.updated_at >= ?1`;

const SALE_ITEMS = `
  SELECT i.uuid, s.invoice_number, p.uuid AS product_uuid, i.product_name, c.name AS category, i.quantity, i.unit_price,
    COALESCE(i.unit_cost, 0) AS unit_cost, i.subtotal, i.updated_at, COALESCE(i.tax_rate, 0) AS tax_rate, COALESCE(i.tax_amount, 0) AS tax_amount,
    p.parent_uuid AS parent_product_uuid, p.variant_label
  FROM sale_items i JOIN sales s ON s.id = i.sale_id LEFT JOIN products p ON p.id = i.product_id LEFT JOIN categories c ON c.id = p.category_id
  WHERE i.updated_at >= ?1
  UNION ALL
  SELECT ri.uuid, r.return_number, p.uuid, ri.product_name, c.name, -ri.quantity, ri.unit_price, ${RETURN_COST}, -ri.subtotal, ri.updated_at,
    COALESCE(ri.tax_rate, 0), -COALESCE(ri.tax_amount, 0), p.parent_uuid, p.variant_label
  FROM sales_return_items ri JOIN sales_returns r ON r.id = ri.return_id JOIN products p ON p.id = ri.product_id LEFT JOIN categories c ON c.id = p.category_id
  WHERE r.deleted = 0 AND ri.updated_at >= ?1`;

/**
 * The cloud counts stock by adding up every change, and uses this number only for a product it does not know yet.
 * The changes sent along are added on top, so they are taken off here.
 */
const PRODUCTS = `
  SELECT p.uuid, p.name, p.barcode, c.name AS category, p.price, COALESCE(p.cost, 0) AS cost, COALESCE(p.wholesale_price, 0) AS wholesale_price,
    ROUND(COALESCE(p.stock_quantity, 0)
      - (SELECT COALESCE(SUM(h.quantity_change), 0) FROM stock_history h
         WHERE h.product_id = p.id AND h.deleted = 0 AND h.change_type != 'addition' AND h.updated_at >= ?1)
      - (SELECT COALESCE(SUM(r.quantity), 0) FROM stock_receipts r WHERE r.product_id = p.id AND r.deleted = 0 AND COALESCE(r.location, 'shop') = 'shop' AND r.updated_at >= ?1), 6) AS stock_quantity,
    COALESCE(p.min_stock_level, 0) AS min_stock_level, COALESCE(p.discount_type, 'none') AS discount_type, COALESCE(p.discount_value, 0) AS discount_value,
    p.is_unlimited, p.product_type, p.unit, NULLIF(p.expire_date, '') AS expire_date, p.is_active, p.deleted, p.updated_at,
    t.uuid AS tax_class_uuid, p.hsn_sac_code, COALESCE(p.has_variants, 0) AS has_variants, p.parent_uuid, p.variant_options, p.variant_attributes, p.variant_label
  FROM products p LEFT JOIN categories c ON c.id = p.category_id LEFT JOIN tax_classes t ON t.id = p.tax_class_id
  WHERE p.updated_at >= ?1 AND COALESCE(p.store_only, 0) = 0 ORDER BY p.has_variants DESC, p.id`;

const stockChanges = (filter: string) => `
  SELECT h.uuid, p.uuid AS product_uuid, h.quantity_change, h.change_type, h.reason, u.username AS cashier, h.updated_at, h.deleted
  FROM stock_history h JOIN products p ON p.id = h.product_id LEFT JOIN users u ON u.id = h.user_id
  WHERE h.uuid IS NOT NULL AND h.change_type ${filter} AND h.updated_at >= ?1 ORDER BY h.id`;

const payments = (table: 'credit' | 'supplier_credit') => `
  SELECT p.uuid, b.uuid AS credit_bill_uuid, p.amount, p.payment_method, p.notes, u.username AS cashier, p.updated_at
  FROM ${table}_payments p JOIN ${table}_bills b ON b.id = p.credit_bill_id LEFT JOIN users u ON u.id = p.user_id WHERE p.updated_at >= ?1 ORDER BY p.id`;

const changed = (table: string, columns: string) => `SELECT uuid, ${columns}, deleted, updated_at FROM ${table} WHERE updated_at >= ?1 ORDER BY id`;

/** In the order they are sent: a row always comes after the rows it points to. */
const QUERIES: [key: string, sql: string][] = [
  ['suppliers', changed('suppliers', 'name, contact_person, phone, email, address, notes, is_active')],
  // An unedited "No Tax" only goes up when a product uses it. Otherwise every phone would add one more.
  ['tax_classes', `SELECT t.uuid, t.name, t.rate, t.split_mode, t.is_default, t.deleted, t.updated_at FROM tax_classes t
     WHERE (t.updated_at >= ?1 AND t.updated_at > '${SEED_TIME}')
       OR (t.updated_at = '${SEED_TIME}' AND EXISTS (SELECT 1 FROM products p WHERE p.tax_class_id = t.id AND p.updated_at >= ?1))`],
  ['customers', `SELECT c.uuid, c.name, c.phone, c.email, c.address, c.notes, c.deleted, c.updated_at, COALESCE(l.points_balance, 0) AS loyalty_points
     FROM customers c LEFT JOIN loyalty_accounts l ON l.customer_id = c.id WHERE c.updated_at >= ?1 ORDER BY c.id`],
  ['expense_categories', changed('expense_categories', 'name')],
  ['bank_accounts', changed('bank_accounts', `account_type, name, bank_name, branch, account_number, holder_name, opening_balance,
     NULLIF(opening_date, '') AS opening_date, notes, is_active, is_system`)],
  ['products', PRODUCTS],
  ['product_suppliers', `SELECT l.uuid, p.uuid AS product_uuid, s.uuid AS supplier_uuid, l.is_primary, l.deleted, l.updated_at
     FROM product_suppliers l JOIN products p ON p.id = l.product_id JOIN suppliers s ON s.id = l.supplier_id WHERE l.updated_at >= ?1 ORDER BY l.id`],
  ['stock_adjustments', stockChanges(`IN ${ADJUSTMENTS}`)],
  // Deliveries ('addition') go up as grr_sessions
  ['stock_history', stockChanges(`NOT IN ${ADJUSTMENTS} AND h.change_type != 'addition'`)],
  ['sales', SALES],
  ['sale_items', SALE_ITEMS],
  ['customer_credit_bills', `SELECT b.uuid, c.uuid AS customer_uuid, b.customer_name, b.customer_phone, s.invoice_number, b.total_amount, b.paid_amount,
       b.remaining_amount, b.status, b.deleted, b.updated_at
     FROM credit_bills b JOIN sales s ON s.id = b.sale_id LEFT JOIN customers c ON c.id = b.customer_id WHERE b.updated_at >= ?1 ORDER BY b.id`],
  ['customer_credit_payments', payments('credit')],
  ['supplier_credit_bills', `SELECT b.uuid, b.batch_id, s.uuid AS supplier_uuid, b.total_amount, b.paid_amount, b.remaining_amount, b.status, b.deleted, b.updated_at
     FROM supplier_credit_bills b JOIN suppliers s ON s.id = b.supplier_id WHERE b.updated_at >= ?1 ORDER BY b.id`],
  ['supplier_credit_payments', payments('supplier_credit')],
  ['till_transactions', `SELECT t.uuid, h.uuid AS shift_uuid, t.transaction_type, t.note, t.amount, t.deleted, t.updated_at
     FROM till_transactions t JOIN shifts h ON h.id = t.shift_id WHERE t.updated_at >= ?1 ORDER BY t.id`],
  ['expense_range_plans', `SELECT p.uuid, c.uuid AS category_uuid, p.purpose, p.range_type, p.amount_per_period, p.start_date, p.end_date, p.total_periods,
       p.status, p.notes, p.deleted, p.updated_at
     FROM expense_range_plans p LEFT JOIN expense_categories c ON c.id = p.category_id WHERE p.updated_at >= ?1 ORDER BY p.id`],
  ['expenses', `SELECT e.uuid, c.uuid AS category_uuid, e.description, e.amount, e.expense_date, e.notes, u.username AS cashier, e.deleted, e.updated_at,
       e.plan_uuid, e.plan_seq
     FROM expenses e LEFT JOIN expense_categories c ON c.id = e.category_id LEFT JOIN users u ON u.id = e.user_id WHERE e.updated_at >= ?1 ORDER BY e.id`],
  ['bank_entries', `SELECT e.uuid, a.uuid AS account_uuid, e.entry_date, e.entry_type, e.direction, e.amount, e.reference, e.description, e.source, e.source_ref,
       e.transfer_uuid, COALESCE(u.username, e.cashier) AS cashier, e.deleted, e.updated_at
     FROM bank_entries e JOIN bank_accounts a ON a.id = e.account_id LEFT JOIN users u ON u.id = e.user_id WHERE e.updated_at >= ?1 ORDER BY e.id`],
  ['bank_cheques', `SELECT c.uuid, c.direction, c.source_type, c.source_uuid, c.party, c.cheque_no, c.bank_name, c.cheque_date, c.amount, c.status,
       a.uuid AS account_uuid, c.entry_uuid, c.settled_date, c.notes, c.deleted, c.updated_at
     FROM bank_cheques c LEFT JOIN bank_accounts a ON a.id = c.account_id WHERE c.updated_at >= ?1 ORDER BY c.id`],
  ['bank_cheque_events', changed('bank_cheque_events', 'cheque_uuid, action, status_after, amount, account_name, user_name, note, event_at')],
];

const parseJson = (value: unknown): unknown => {
  try { return typeof value === 'string' && value ? JSON.parse(value) : null; } catch { return null; }
};

/** Every request needed to send what changed since `since`. Always at least one, which also tests the connection. */
export async function buildRounds(tx: Pick<SqlDriver, 'get' | 'all'>, since: string): Promise<Payload[]> {
  const lists: [string, Row[]][] = [];
  const late: Row[] = [];
  for (const [key, sql] of QUERIES) {
    let rows = await tx.all<Row>(sql, [since]);
    if (key === 'products') {
      rows = rows.map((p) => ({ ...p, variant_options: parseJson(p.variant_options), variant_attributes: parseJson(p.variant_attributes) }));
    }
    if (key === 'sales') {
      const quiet = await sendsOwnSms(tx);
      rows = rows.map(({ no_sms, ...sale }) => {
        if (!(no_sms || quiet) || !sale.customer_phone) return sale;
        // The cloud texts the bill when a new sale has a phone number. Nobody wants that for an old bill, or one that
        // this phone texts itself, so its number follows once the cloud already has the sale.
        late.push(sale);
        return { ...sale, customer_phone: null };
      });
    }
    lists.push([key, rows]);
  }
  lists.push(['grr_sessions', await getDeliveries(tx, since)]);
  const shifts = await getShifts(tx, since);
  lists.push(['shift_sessions', shifts]);
  // The cloud replaces its whole summary with this one, so it is only sent when it changed
  if (shifts.length) lists.push(['shifts', await getShiftTotals(tx)]);

  const saved = new Map((await tx.all<{ key: string; value: string }>(
    "SELECT key, value FROM app_settings WHERE key IN ('bill_name', 'currency_symbol', 'variants_enabled', 'variants_enabled_updated_at')",
  )).map((r) => [r.key, r.value]));
  const common: Payload = {
    business_name: saved.get('bill_name') ?? '', currency_symbol: saved.get('currency_symbol') ?? '',
    // Even when empty: without this key the cloud takes us for an old version and overwrites its stock numbers
    stock_history: [],
    ...(saved.get('variants_enabled_updated_at') ? {
      variants_enabled: saved.get('variants_enabled') === '1', variants_enabled_updated_at: saved.get('variants_enabled_updated_at'),
    } : {}),
  };

  const rounds: Payload[] = [{ ...common }];
  let space = ROUND_SIZE;
  const add = (key: string, rows: Row[], whole: boolean) => {
    for (let at = 0; at < rows.length;) {
      if (space <= 0 || (whole && space < rows.length && space < ROUND_SIZE)) {
        rounds.push({ ...common });
        space = ROUND_SIZE;
      }
      const part = rows.slice(at, whole ? undefined : at + space);
      rounds[rounds.length - 1][key] = part;
      at += part.length;
      space -= part.length;
    }
  };
  for (const [key, rows] of lists) add(key, rows, key === 'shifts');
  if (late.length) {
    space = 0;
    add('sales', late, false);
  }
  return rounds;
}

/** The shop texts bills with its own account, or wants no bill SMS at all. */
async function sendsOwnSms(tx: Pick<SqlDriver, 'all'>): Promise<boolean> {
  const rows = await tx.all<{ key: string; value: string }>("SELECT key, value FROM app_settings WHERE key IN ('sms_api_user_id', 'sms_api_key', 'sms_bill_enabled')");
  const value = (key: string) => rows.find((r) => r.key === key)?.value ?? '';
  return value('sms_bill_enabled') === '0' || hasOwnSms({ sms_api_user_id: value('sms_api_user_id'), sms_api_key: value('sms_api_key') });
}

/** Without deliveries into the Store: like the rest of the Store they stay on this phone, and only a transfer changes the shop's stock. */
async function getDeliveries(tx: Pick<SqlDriver, 'get' | 'all'>, since: string): Promise<Row[]> {
  const batches = await tx.all<{ batch_id: string; supplier_uuid: string }>(
    `SELECT DISTINCT r.batch_id, s.uuid AS supplier_uuid FROM stock_receipts r JOIN suppliers s ON s.id = r.supplier_id
     WHERE r.batch_id IS NOT NULL AND COALESCE(r.location, 'shop') = 'shop' AND r.updated_at >= ?`, [since],
  );
  const sessions: Row[] = [];
  for (const { batch_id, supplier_uuid } of batches) {
    sessions.push({
      batch_id, supplier_uuid,
      lines: await tx.all<Row>(
        `SELECT r.uuid, p.uuid AS product_uuid, r.quantity, r.unit_cost, r.unit_price, r.total_cost, r.payment_method, r.reference_number, r.notes,
           r.received_at, r.updated_at, r.deleted FROM stock_receipts r JOIN products p ON p.id = r.product_id WHERE r.batch_id = ? ORDER BY r.id`, [batch_id],
      ),
      payment: await tx.get<Row>(
        `SELECT p.uuid, p.amount, p.payment_method, p.status, p.notes, p.updated_at FROM supplier_payments p JOIN stock_receipts r ON r.id = p.stock_receipt_id
         WHERE r.batch_id = ? AND p.deleted = 0 ORDER BY p.id LIMIT 1`, [batch_id],
      ),
      credit_bill: await tx.get<Row>(
        `SELECT uuid, total_amount, paid_amount, remaining_amount, status, updated_at, deleted FROM supplier_credit_bills WHERE batch_id = ?`, [batch_id],
      ),
    });
  }
  return sessions;
}

async function getShifts(tx: Pick<SqlDriver, 'get' | 'all'>, since: string): Promise<Row[]> {
  const shifts = await tx.all<{ id: number; uuid: string; username: string; updated_at: string }>(
    `SELECT s.id, s.uuid, u.username, s.updated_at FROM shifts s JOIN users u ON u.id = s.user_id
     WHERE s.status = 'closed' AND s.deleted = 0 AND s.updated_at >= ? ORDER BY s.id`, [since],
  );
  const rows: Row[] = [];
  for (const { id, uuid, username, updated_at } of shifts) {
    const s = await getShiftSummary(tx, id);
    rows.push({
      uuid, cashier: username, full_name: s.cashier, start_time: s.start_time, end_time: s.end_time, total_sales: s.sales, cash_sales: s.cash,
      card_sales: s.card, bank_sales: s.bank_transfer + s.cheque, till_amount: s.expected_cash - s.cash, entered_cash: s.counted ?? 0,
      cash_short_over: s.difference ?? 0, notes: s.notes || null, status: 'closed', updated_at,
    });
  }
  return rows;
}

const getShiftTotals = (tx: Pick<SqlDriver, 'all'>) => tx.all<Row>(
  `SELECT u.username AS cashier, COALESCE(NULLIF(u.full_name, ''), u.username) AS full_name, COUNT(*) AS shift_count,
     SUM((SELECT COALESCE(SUM(total_amount), 0) FROM sales WHERE shift_id = s.id AND deleted = 0)) AS total_sales, SUM(COALESCE(s.end_amount, 0)) AS total_end_amount
   FROM shifts s JOIN users u ON u.id = s.user_id WHERE s.status = 'closed' AND s.deleted = 0 GROUP BY u.id`,
);
