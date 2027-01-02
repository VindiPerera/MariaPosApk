import { randomUUID } from 'expo-crypto';
import type { Database } from '@/db/database';
import type { SqlDriver } from '@/db/types';
import { logAction } from './audit';
import { can, type Actor } from './permissions';
import { allocate, settleParts, settleSql, toMoney, type SettleMethod, type SettlePart } from './settlement';
import { requireShift } from './shifts';
import { visible, type SalesLimit, type Visible } from './salesLimit';
import { utcNow } from './time';

export interface Customer { id: number; name: string; phone: string | null }
export interface CustomerInput { name: string; phone: string; email: string; address: string; notes: string }
export interface CustomerDetails extends CustomerInput { id: number; bills: number; spent: number; owed: number; points: number }
export const WALK_IN = 'Walk-in Customer';

const likeOf = (search: string) => `%${search.trim().replace(/[\\%_]/g, '\\$&')}%`;

export const searchCustomers = (db: Database, search: string, limit = 8) =>
  db.all<Customer>(
    `SELECT id, name, phone FROM customers WHERE deleted = 0 AND (name LIKE ?1 ESCAPE '\\' OR phone LIKE ?1 ESCAPE '\\')
     ORDER BY name COLLATE NOCASE LIMIT ?2`, [likeOf(search), limit],
  );

const findCustomer = (db: Pick<SqlDriver, 'get'>, name: string, phone: string, exceptId = 0) =>
  db.get<{ id: number }>(
    "SELECT id FROM customers WHERE name = ? COLLATE NOCASE AND COALESCE(phone, '') = ? AND deleted = 0 AND id != ?", [name.trim(), phone.trim(), exceptId],
  );

/** The saved customer with exactly this name and phone. */
export const getCustomerId = async (db: Database, name: string, phone: string) => (await findCustomer(db, name, phone))?.id ?? null;

/** The saved customer with this name and phone, or a new one. */
export async function findOrAddCustomer(tx: SqlDriver, name: string, phone: string): Promise<number> {
  return (await findCustomer(tx, name, phone))?.id ?? insertCustomer(tx, { name, phone, email: '', address: '', notes: '' });
}

async function insertCustomer(tx: SqlDriver, c: CustomerInput): Promise<number> {
  const { lastInsertRowId } = await tx.run(
    'INSERT INTO customers (name, phone, email, address, notes, uuid, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [c.name, c.phone, c.email, c.address, c.notes, randomUUID(), utcNow()],
  );
  return lastInsertRowId;
}

// Counted per customer from their own rows, so bills and debts never multiply each other
const details = ({ sales, returns }: Visible) => `
  SELECT c.id, c.name, COALESCE(c.phone, '') AS phone, COALESCE(c.email, '') AS email, COALESCE(c.address, '') AS address,
    COALESCE(c.notes, '') AS notes, (SELECT COUNT(*) FROM ${sales} WHERE customer_id = c.id AND deleted = 0) AS bills,
    (SELECT COALESCE(SUM(total_amount), 0) FROM ${sales} WHERE customer_id = c.id AND deleted = 0)
      - (SELECT COALESCE(SUM(r.total_refund_amount), 0) FROM ${returns} r JOIN ${sales} s ON s.id = r.original_sale_id
          WHERE s.customer_id = c.id AND r.deleted = 0) AS spent,
    (SELECT COALESCE(SUM(remaining_amount), 0) FROM credit_bills WHERE customer_id = c.id AND deleted = 0) AS owed,
    COALESCE((SELECT points_balance FROM loyalty_accounts WHERE customer_id = c.id), 0) AS points
  FROM customers c WHERE c.deleted = 0`;

export const listCustomers = (db: Database, search: string, limit = 50, salesLimit?: SalesLimit | null) =>
  db.all<CustomerDetails>(
    `${details(visible(salesLimit))} AND (c.name LIKE ?1 ESCAPE '\\' OR c.phone LIKE ?1 ESCAPE '\\' OR c.email LIKE ?1 ESCAPE '\\')
     ORDER BY c.name COLLATE NOCASE, c.id LIMIT ?2`, [likeOf(search), limit],
  );

export const getCustomer = (db: Database, id: number, salesLimit?: SalesLimit | null) => db.get<CustomerDetails>(`${details(visible(salesLimit))} AND c.id = ?`, [id]);

const requireCustomers = (actor: Actor) => { if (!can(actor, 'can_manage_customers')) throw new Error('You are not allowed to change customers.'); };

export async function saveCustomer(db: Database, actor: Actor, input: CustomerInput, id?: number): Promise<number> {
  requireCustomers(actor);
  const c = Object.fromEntries(Object.entries(input).map(([key, value]) => [key, value.trim()])) as unknown as CustomerInput;
  if (!c.name) throw new Error('Enter the customer name.');
  return db.write(async (tx) => {
    if (await findCustomer(tx, c.name, c.phone, id)) throw new Error('A customer with this name and phone already exists.');
    const customerId = id ?? (await insertCustomer(tx, c));
    if (id) {
      await tx.run('UPDATE customers SET name = ?, phone = ?, email = ?, address = ?, notes = ?, updated_at = ? WHERE id = ?', [
        c.name, c.phone, c.email, c.address, c.notes, utcNow(), id,
      ]);
    }
    await logAction(tx, actor, id ? 'CUSTOMER_EDIT' : 'CUSTOMER_ADD', { type: 'customer', id: customerId, details: c.name });
    return customerId;
  });
}

export async function deleteCustomer(db: Database, actor: Actor, id: number): Promise<void> {
  requireCustomers(actor);
  await db.write(async (tx) => {
    if (await tx.get('SELECT 1 AS found FROM sales WHERE customer_id = ?1 UNION ALL SELECT 1 FROM credit_bills WHERE customer_id = ?1 LIMIT 1', [id])) {
      throw new Error('This customer has bills, so they cannot be deleted.');
    }
    await tx.run('UPDATE customers SET deleted = 1, updated_at = ? WHERE id = ?', [utcNow(), id]);
    await logAction(tx, actor, 'CUSTOMER_DELETE', { type: 'customer', id });
  });
}

export interface CustomerBill { id: number; invoice_number: string; sale_date: string; total_amount: number; payment_method: string }
export const listCustomerBills = (db: Database, customerId: number, limit = 50, salesLimit?: SalesLimit | null) =>
  db.all<CustomerBill>(
    `SELECT id, invoice_number, sale_date, total_amount, payment_method FROM ${visible(salesLimit).sales} WHERE customer_id = ? AND deleted = 0 ORDER BY id DESC LIMIT ?`, [customerId, limit],
  );

export interface PointsRow { type: string; points: number; note: string; created_at: string }
export const listPoints = (db: Database, customerId: number, limit = 30) =>
  db.all<PointsRow>(
    "SELECT type, points, COALESCE(note, '') AS note, created_at FROM loyalty_transactions WHERE customer_id = ? ORDER BY id DESC LIMIT ?", [customerId, limit],
  );

export interface Debtor { id: number; name: string; phone: string | null; bills: number; owed: number; since: string }
export const listDebtors = (db: Database, search = '') =>
  db.all<Debtor>(
    `SELECT c.id, c.name, c.phone, COUNT(*) AS bills, SUM(b.remaining_amount) AS owed, MIN(b.created_at) AS since
     FROM credit_bills b JOIN customers c ON c.id = b.customer_id
     WHERE b.deleted = 0 AND b.remaining_amount > 0 AND (c.name LIKE ?1 ESCAPE '\\' OR c.phone LIKE ?1 ESCAPE '\\')
     GROUP BY c.id ORDER BY owed DESC`, [likeOf(search)],
  );

export type CreditStatus = 'all' | 'pending' | 'partial' | 'paid';
export interface CreditBillRow { id: number; sale_id: number; customer_id: number | null; customer: string; phone: string; invoice_number: string; created_at: string; total_amount: number; paid_amount: number; remaining: number; status: Exclude<CreditStatus, 'all'> }
/** Every credit bill of these days (YYYY-MM-DD, both included), paid ones too. A sales limit hides bills here as in the sales history. */
export async function listCreditBills(
  db: Database, filter: { search: string; status: CreditStatus; from: string; to: string }, limit = 100, salesLimit?: SalesLimit | null,
) {
  const from = `FROM credit_bills b JOIN ${visible(salesLimit).sales} s ON s.id = b.sale_id LEFT JOIN customers c ON c.id = b.customer_id
    WHERE b.deleted = 0 AND b.created_at >= ?1 AND b.created_at < date(?2, '+1 day') AND (?3 = 'all' OR b.status = ?3)
      AND (COALESCE(c.name, b.customer_name, '') LIKE ?4 ESCAPE '\\' OR COALESCE(c.phone, b.customer_phone, '') LIKE ?4 ESCAPE '\\' OR s.invoice_number LIKE ?4 ESCAPE '\\')`;
  const params = [filter.from, filter.to, filter.status, likeOf(filter.search)];
  const [rows, totals] = await Promise.all([
    db.all<CreditBillRow>(
      `SELECT b.id, b.sale_id, b.customer_id, COALESCE(c.name, b.customer_name, '') AS customer, COALESCE(c.phone, b.customer_phone, '') AS phone, s.invoice_number,
         b.created_at, b.total_amount, b.paid_amount, b.remaining_amount AS remaining, b.status ${from} ORDER BY b.created_at DESC, b.id DESC LIMIT ?5`, [...params, limit]),
    db.get<{ count: number; total: number; paid: number; owed: number }>(
      `SELECT COUNT(*) AS count, COALESCE(SUM(b.total_amount), 0) AS total, COALESCE(SUM(b.paid_amount), 0) AS paid, COALESCE(SUM(b.remaining_amount), 0) AS owed ${from}`, params),
  ]);
  return { rows, totals: totals! };
}

export interface CreditBill { id: number; sale_id: number; invoice_number: string; created_at: string; total_amount: number; paid_amount: number; remaining: number }
export interface CreditPayment { id: number; amount: number; payment_method: string; payment_date: string; notes: string; cashier: string; invoice_number: string }

export async function getCredit(db: Database, customerId: number) {
  const [bills, payments] = await Promise.all([
    db.all<CreditBill>(
      `SELECT b.id, b.sale_id, s.invoice_number, b.created_at, b.total_amount, b.paid_amount, b.remaining_amount AS remaining
       FROM credit_bills b JOIN sales s ON s.id = b.sale_id
       WHERE b.customer_id = ? AND b.deleted = 0 AND b.remaining_amount > 0 ORDER BY b.created_at, b.id`, [customerId],
    ),
    db.all<CreditPayment>(
      `SELECT p.id, p.amount, p.payment_method, p.payment_date, COALESCE(p.notes, '') AS notes, s.invoice_number,
         COALESCE(NULLIF(u.full_name, ''), u.username, '') AS cashier
       FROM credit_payments p JOIN credit_bills b ON b.id = p.credit_bill_id JOIN sales s ON s.id = b.sale_id
       LEFT JOIN users u ON u.id = p.user_id WHERE b.customer_id = ? ORDER BY p.id DESC LIMIT 50`, [customerId],
    ),
  ]);
  return { bills, payments, owed: toMoney(bills.reduce((sum, b) => sum + b.remaining, 0)) };
}

/** Takes money for one credit bill, or for all of a customer's bills starting with the oldest. */
export async function takeCreditPayment(
  db: Database, actor: Actor, customerId: number, input: { amount: number; method: SettleMethod; notes: string; billId?: number; split?: SettlePart[] },
): Promise<void> {
  if (!can(actor, 'can_access_credit')) throw new Error('You are not allowed to take credit payments.');
  await db.write(async (tx) => {
    const shift = await requireShift(tx, actor.id);
    const parts = settleParts(input);
    for (const part of parts) {
      // Read again for each part, because the part before it paid some of these bills
      const bills = await tx.all<{ id: number; remaining: number }>(
        `SELECT id, remaining_amount AS remaining FROM credit_bills
         WHERE customer_id = ?1 AND deleted = 0 AND remaining_amount > 0 AND (?2 IS NULL OR id = ?2) ORDER BY created_at, id`, [customerId, input.billId ?? null],
      );
      for (const { id, amount } of allocate(bills, part.amount)) {
        await tx.run(
          'INSERT INTO credit_payments (credit_bill_id, amount, payment_method, user_id, notes, uuid, updated_at, shift_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
          [id, amount, part.method, actor.id, input.notes.trim(), randomUUID(), utcNow(), shift.id],
        );
        await tx.run(settleSql('credit_bills'), [amount, utcNow(), id]);
      }
    }
    await logAction(tx, actor, 'CREDIT_PAYMENT', { type: 'customer', id: customerId, details: parts.map((p) => `${p.amount} ${p.method}`).join(', ') });
  });
}
