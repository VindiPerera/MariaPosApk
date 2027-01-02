import { randomUUID } from 'expo-crypto';
import type { Database } from '@/db/database';
import type { SqlDriver } from '@/db/types';
import { logAction } from './audit';
import type { Actor } from './permissions';
import { allocate, isDay, settleSql, takeFromDrawer, toMoney, type SettleMethod, settleParts, type SettlePart } from './settlement';
import { getOpenShift } from './shifts';
import { changeStock, requireInventory, requireWholeQuantity } from './stock';
import { addToStoreStock } from './store';
import { utcNow } from './time';

export interface SupplierInput { name: string; contact_person: string; phone: string; email: string; address: string; notes: string }
export interface Supplier extends SupplierInput { id: number; owed: number }

const SUPPLIER = `
  SELECT s.id, s.name, COALESCE(s.contact_person, '') AS contact_person, COALESCE(s.phone, '') AS phone, COALESCE(s.email, '') AS email,
    COALESCE(s.address, '') AS address, COALESCE(s.notes, '') AS notes,
    (SELECT COALESCE(SUM(remaining_amount), 0) FROM supplier_credit_bills WHERE supplier_id = s.id AND deleted = 0) AS owed
  FROM suppliers s WHERE s.deleted = 0`;

export const listSuppliers = (db: Database, search = '') =>
  db.all<Supplier>(
    `${SUPPLIER} AND (s.name LIKE ?1 ESCAPE '\\' OR s.phone LIKE ?1 ESCAPE '\\' OR s.contact_person LIKE ?1 ESCAPE '\\') ORDER BY s.name COLLATE NOCASE`,
    [`%${search.trim().replace(/[\\%_]/g, '\\$&')}%`],
  );
export const getSupplier = (db: Pick<SqlDriver, 'get'>, id: number) => db.get<Supplier>(`${SUPPLIER} AND s.id = ?`, [id]);

export async function saveSupplier(db: Database, actor: Actor, input: SupplierInput, id?: number): Promise<number> {
  requireInventory(actor);
  const name = input.name.trim();
  if (!name) throw new Error('Enter the supplier name.');
  const values = [name, input.contact_person.trim(), input.phone.trim(), input.email.trim(), input.address.trim(), input.notes.trim(), utcNow()];
  return db.write(async (tx) => {
    if (await tx.get('SELECT 1 AS found FROM suppliers WHERE name = ? COLLATE NOCASE AND deleted = 0 AND id != ?', [name, id ?? 0])) {
      throw new Error('That supplier already exists.');
    }
    let supplierId = id;
    if (id) {
      await tx.run('UPDATE suppliers SET name = ?, contact_person = ?, phone = ?, email = ?, address = ?, notes = ?, updated_at = ? WHERE id = ?', [...values, id]);
    } else {
      supplierId = (await tx.run(
        'INSERT INTO suppliers (name, contact_person, phone, email, address, notes, updated_at, uuid) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [...values, randomUUID()],
      )).lastInsertRowId;
    }
    await logAction(tx, actor, id ? 'SUPPLIER_EDIT' : 'SUPPLIER_ADD', { type: 'supplier', id: supplierId, details: name });
    return supplierId!;
  });
}

export async function deleteSupplier(db: Database, actor: Actor, id: number): Promise<void> {
  requireInventory(actor);
  await db.write(async (tx) => {
    const supplier = await getSupplier(tx, id);
    if (!supplier) throw new Error('This supplier no longer exists.');
    if (supplier.owed > 0) throw new Error('You still owe this supplier money, so they cannot be deleted.');
    await tx.run('UPDATE suppliers SET is_active = 0, deleted = 1, updated_at = ? WHERE id = ?', [utcNow(), id]);
    await logAction(tx, actor, 'SUPPLIER_DELETE', { type: 'supplier', id, details: supplier.name });
  });
}

export interface ReceiveLine { productId: number; name: string; quantity: number; unitCost: number; unitPrice: number; lot: string; expiry: string }
export interface SupplierPayment { amount: number; method: SettleMethod; chequeDate: string; notes: string; fromDrawer: boolean }

function checkPayment(payment: SupplierPayment) {
  if (payment.method === 'cheque' && !isDay(payment.chequeDate)) throw new Error('Enter the cheque date as YYYY-MM-DD.');
}

/** Saves one delivery: stock, batches, costs, the payment, and what is still owed. Returns its batch id. */
export async function receiveStock(db: Database, actor: Actor, input: {
  supplierId: number; lines: ReceiveLine[]; receivedOn: string; reference: string; notes: string; payment: SupplierPayment;
  /** Where the goods go. Goods in the Store are sold after a transfer to the shop. */
  location?: 'shop' | 'warehouse';
}): Promise<string> {
  requireInventory(actor);
  const { lines, payment, location = 'shop' } = input;
  if (!lines.length) throw new Error('Add at least one product.');
  if (!isDay(input.receivedOn)) throw new Error('Enter the date as YYYY-MM-DD.');
  for (const l of lines) {
    if (!(l.quantity > 0)) throw new Error(`${l.name}: enter the quantity.`);
    if (!(l.unitCost > 0)) throw new Error(`${l.name}: enter the cost.`);
    if (!(l.unitPrice > 0)) throw new Error(`${l.name}: enter the selling price.`);
    if (l.expiry && !isDay(l.expiry)) throw new Error(`${l.name}: enter the expiry date as YYYY-MM-DD.`);
  }
  const costs = lines.map((l) => toMoney(l.quantity * l.unitCost));
  const total = toMoney(costs.reduce((sum, c) => sum + c, 0));
  const paid = toMoney(payment.amount);
  if (!(paid >= 0)) throw new Error('Enter a valid amount paid.');
  if (paid > total) throw new Error('The amount paid is more than the total.');
  if (paid > 0) checkPayment(payment);

  return db.write(async (tx) => {
    const supplier = await getSupplier(tx, input.supplierId);
    if (!supplier) throw new Error('Choose a supplier.');
    const time = await tx.get<{ today: string; clock: string }>("SELECT date('now', 'localtime') AS today, time('now', 'localtime') AS clock");
    if (input.receivedOn > time!.today) throw new Error('The date cannot be in the future.');
    const receivedAt = `${input.receivedOn} ${input.receivedOn === time!.today ? time!.clock : '00:00:00'}`;
    const batchId = randomUUID();
    const grn = await nextGrn(tx);
    const perLine = toMoney(Math.floor((paid / lines.length) * 100) / 100);
    let firstReceipt = 0;

    for (const [i, l] of lines.entries()) {
      const old = await tx.get<{ cost: number | null }>('SELECT cost FROM products WHERE id = ? AND deleted = 0', [l.productId]);
      if (!old) throw new Error(`${l.name} no longer exists. Remove it from the list.`);
      await requireWholeQuantity(tx, l.productId, l.quantity);
      const { lastInsertRowId: receiptId } = await tx.run(
        `INSERT INTO stock_receipts (supplier_id, product_id, quantity, unit_cost, unit_price, total_cost, payment_method, amount_paid,
           cheque_passing_date, reference_number, grn_number, notes, user_id, received_at, batch_id, updated_at, uuid, location)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [supplier.id, l.productId, l.quantity, l.unitCost, l.unitPrice, costs[i], payment.method,
          i === lines.length - 1 ? toMoney(paid - perLine * i) : perLine, paid > 0 && payment.method === 'cheque' ? payment.chequeDate : null,
          input.reference.trim(), grn, input.notes.trim(), actor.id, receivedAt, batchId, utcNow(), randomUUID(), location],
      );
      firstReceipt ||= receiptId;
      if (old.cost !== l.unitCost) {
        await tx.run('INSERT INTO product_cost_history (product_id, old_cost, new_cost, changed_at, changed_by_user_id) VALUES (?, ?, ?, ?, ?)', [
          l.productId, old.cost, l.unitCost, utcNow(), actor.id,
        ]);
      }
      if (location === 'warehouse') {
        // The shop keeps its price, because nothing new is on the shelf yet
        await tx.run('UPDATE products SET cost = ?, updated_at = ? WHERE id = ?', [l.unitCost, utcNow(), l.productId]);
        await addToStoreStock(tx, actor, l.productId, {
          quantity: l.quantity, cost: l.unitCost, reference: grn, reason: [l.lot.trim() && `Lot ${l.lot.trim()}`, l.expiry && `Expires ${l.expiry}`].filter(Boolean).join(', '),
        });
      } else {
        // The product shows the newest price. Stock already on the shelf keeps its own price until it is sold.
        await tx.run('UPDATE products SET cost = ?, price = ?, updated_at = ? WHERE id = ?', [l.unitCost, l.unitPrice, utcNow(), l.productId]);
        await changeStock(tx, {
          productId: l.productId, quantity: l.quantity, type: 'addition', reason: `${grn} from ${supplier.name}`, userId: actor.id,
          batch: { receiptId, receivedAt, lot: l.lot.trim() || null, expiry: l.expiry || null },
        });
      }
      await tx.run(
        `INSERT INTO product_suppliers (product_id, supplier_id, is_primary, uuid, updated_at)
         SELECT ?1, ?2, NOT EXISTS (SELECT 1 FROM product_suppliers WHERE product_id = ?1 AND is_primary = 1 AND deleted = 0), ?3, ?4
         WHERE true ON CONFLICT (product_id, supplier_id) DO UPDATE SET deleted = 0, updated_at = excluded.updated_at`,
        [l.productId, supplier.id, randomUUID(), utcNow()],
      );
    }
    if (paid > 0) {
      await tx.run(
        `INSERT INTO supplier_payments (supplier_id, stock_receipt_id, amount, payment_method, cheque_passing_date, status, notes, user_id,
           cleared_at, updated_at, uuid, shift_id)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, CASE WHEN ?6 = 'cleared' THEN datetime('now', 'localtime') END, ?9, ?10, ?11)`,
        [supplier.id, firstReceipt, paid, payment.method, payment.method === 'cheque' ? payment.chequeDate : null,
          payment.method === 'cheque' ? 'pending' : 'cleared', payment.notes.trim(), actor.id, utcNow(), randomUUID(),
          (await getOpenShift(tx, actor.id))?.id ?? null],
      );
      if (payment.method === 'cash' && payment.fromDrawer) await takeFromDrawer(tx, actor, paid, supplier.name);
    }
    const remaining = toMoney(total - paid);
    if (remaining > 0) {
      await tx.run(
        `INSERT INTO supplier_credit_bills (batch_id, supplier_id, total_amount, paid_amount, remaining_amount, status, uuid, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [batchId, supplier.id, total, paid, remaining, paid > 0 ? 'partial' : 'pending', randomUUID(), utcNow()],
      );
    }
    await logAction(tx, actor, 'STOCK_RECEIVE', { type: 'grn', id: grn, details: `${supplier.name}${location === 'warehouse' ? ' into the Store' : ''}: ${lines.length} item(s), total ${total}, paid ${paid}` });
    return batchId;
  });
}

/** e.g. GRN-MK7Q-000012. The phone's prefix keeps numbers from two phones apart. */
async function nextGrn(tx: SqlDriver): Promise<string> {
  const row = await tx.get<{ n: string | null; prefix: string | null }>(
    `SELECT (SELECT value FROM app_settings WHERE key = 'next_grn_number') AS n, (SELECT value FROM app_settings WHERE key = 'invoice_prefix') AS prefix`,
  );
  const number = Number(row!.n) || 1;
  await tx.run("INSERT OR REPLACE INTO app_settings (key, value) VALUES ('next_grn_number', ?)", [String(number + 1)]);
  return ['GRN', row!.prefix, String(number).padStart(6, '0')].filter(Boolean).join('-');
}

/** Pays what is owed to a supplier, oldest delivery first. */
export async function paySupplier(db: Database, actor: Actor, supplierId: number, payment: SupplierPayment & { split?: SettlePart[] }): Promise<void> {
  requireInventory(actor);
  const parts = settleParts(payment);
  for (const { method } of parts) checkPayment({ ...payment, method });
  await db.write(async (tx) => {
    const supplier = await getSupplier(tx, supplierId);
    if (!supplier) throw new Error('This supplier no longer exists.');
    const shift = await getOpenShift(tx, actor.id);
    for (const { method, amount: paid } of parts) {
      // Read again for each part, because the part before it paid some of these bills
      const bills = await tx.all<{ id: number; remaining: number }>(
        `SELECT id, remaining_amount AS remaining FROM supplier_credit_bills
         WHERE supplier_id = ? AND deleted = 0 AND remaining_amount > 0 ORDER BY created_at, id`, [supplierId],
      );
      const notes = [method === 'cheque' ? `Cheque date: ${payment.chequeDate}` : '', payment.notes.trim()].filter(Boolean).join(' | ');
      for (const { id, amount } of allocate(bills, paid)) {
        await tx.run(
          `INSERT INTO supplier_credit_payments (credit_bill_id, amount, payment_method, user_id, notes, uuid, updated_at, shift_id)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, [id, amount, method, actor.id, notes, randomUUID(), utcNow(), shift?.id ?? null],
        );
        await tx.run(settleSql('supplier_credit_bills'), [amount, utcNow(), id]);
      }
      if (method === 'cash' && payment.fromDrawer) await takeFromDrawer(tx, actor, paid, supplier.name);
    }
    await logAction(tx, actor, 'SUPPLIER_PAYMENT', { type: 'supplier', id: supplierId, details: `${supplier.name}: ${parts.map((p) => `${p.amount} ${p.method}`).join(', ')}` });
  });
}

export interface StatementRow { day: string; kind: 'delivery' | 'payment'; reference: string; amount: number; balance: number; batch_id: string | null }

/** Deliveries and payments with the balance owed after each one, newest first. */
export const getStatement = (db: Database, supplierId: number) =>
  db.all<StatementRow>(
    `WITH events AS (
       SELECT MIN(received_at) AS at, 0 AS step, MIN(id) AS seq, 'delivery' AS kind,
         MAX(grn_number) || CASE WHEN MAX(COALESCE(reference_number, '')) != '' THEN ' / ' || MAX(reference_number) ELSE '' END AS reference,
         SUM(total_cost) AS amount, batch_id FROM stock_receipts WHERE supplier_id = ?1 AND deleted = 0 GROUP BY batch_id
       UNION ALL
       SELECT p.payment_date, 1, p.id, 'payment', REPLACE(p.payment_method, '_', ' ') || ' ' || COALESCE(p.notes, ''), -p.amount, NULL
         FROM supplier_payments p WHERE p.supplier_id = ?1 AND p.deleted = 0 AND p.status != 'cancelled'
       UNION ALL
       SELECT p.payment_date, 1, p.id, 'payment', REPLACE(p.payment_method, '_', ' ') || ' ' || COALESCE(p.notes, ''), -p.amount, NULL
         FROM supplier_credit_payments p JOIN supplier_credit_bills b ON b.id = p.credit_bill_id
         WHERE b.supplier_id = ?1 AND b.deleted = 0 AND p.deleted = 0)
     SELECT date(at) AS day, kind, TRIM(reference) AS reference, amount, batch_id,
       ROUND(SUM(amount) OVER (ORDER BY at, step, seq ROWS UNBOUNDED PRECEDING), 2) AS balance
     FROM events ORDER BY at DESC, step DESC, seq DESC LIMIT 200`, [supplierId],
  );

export interface PendingCheque { id: number; amount: number; cheque_passing_date: string; notes: string }
export const listPendingCheques = (db: Database, supplierId: number) =>
  db.all<PendingCheque>(
    `SELECT id, amount, cheque_passing_date, COALESCE(notes, '') AS notes FROM supplier_payments
     WHERE supplier_id = ? AND status = 'pending' AND deleted = 0 ORDER BY cheque_passing_date`, [supplierId],
  );

export async function clearCheque(db: Database, actor: Actor, id: number): Promise<void> {
  requireInventory(actor);
  await db.write(async (tx) => {
    await tx.run("UPDATE supplier_payments SET status = 'cleared', cleared_at = datetime('now', 'localtime'), updated_at = ? WHERE id = ? AND status = 'pending'", [utcNow(), id]);
    await logAction(tx, actor, 'CHEQUE_CLEAR', { type: 'supplier_payment', id });
  });
}

export interface Delivery {
  batch_id: string; grn_number: string; reference_number: string; supplier: string; received_at: string; notes: string;
  items: number; total: number; paid: number; owed: number; location: 'shop' | 'warehouse';
}
const DELIVERY = `
  SELECT r.batch_id, MAX(r.grn_number) AS grn_number, MAX(COALESCE(r.reference_number, '')) AS reference_number, s.name AS supplier,
    MIN(r.received_at) AS received_at, MAX(COALESCE(r.notes, '')) AS notes, COUNT(*) AS items, SUM(r.total_cost) AS total, MAX(COALESCE(r.location, 'shop')) AS location,
    COALESCE((SELECT remaining_amount FROM supplier_credit_bills b WHERE b.batch_id = r.batch_id AND b.deleted = 0), 0) AS owed
  FROM stock_receipts r JOIN suppliers s ON s.id = r.supplier_id WHERE r.deleted = 0`;
const withPaid = (d: Omit<Delivery, 'paid'>): Delivery => ({ ...d, paid: toMoney(d.total - d.owed) });

export async function listDeliveries(db: Database, search = '', limit = 50): Promise<Delivery[]> {
  const rows = await db.all<Omit<Delivery, 'paid'>>(
    `${DELIVERY} AND (s.name LIKE ?1 ESCAPE '\\' OR r.grn_number LIKE ?1 ESCAPE '\\' OR r.reference_number LIKE ?1 ESCAPE '\\')
     GROUP BY r.batch_id ORDER BY received_at DESC, MIN(r.id) DESC LIMIT ?2`, [`%${search.trim().replace(/[\\%_]/g, '\\$&')}%`, limit],
  );
  return rows.map(withPaid);
}

export interface DeliveryLine { product_name: string; quantity: number; unit: string; unit_cost: number; unit_price: number; total_cost: number; lot: string; expiry: string }
export async function getDelivery(db: Database, batchId: string): Promise<{ delivery: Delivery; lines: DeliveryLine[] }> {
  const row = await db.get<Omit<Delivery, 'paid'>>(`${DELIVERY} AND r.batch_id = ? GROUP BY r.batch_id`, [batchId]);
  if (!row) throw new Error('This delivery does not exist.');
  const lines = await db.all<DeliveryLine>(
    `SELECT p.name AS product_name, r.quantity, CASE WHEN p.product_type = 'unit' THEN COALESCE(p.unit, '') ELSE '' END AS unit,
       r.unit_cost, r.unit_price, r.total_cost, COALESCE(b.lot_number, '') AS lot, COALESCE(b.expire_date, '') AS expiry
     FROM stock_receipts r JOIN products p ON p.id = r.product_id LEFT JOIN stock_batches b ON b.stock_receipt_id = r.id
     WHERE r.batch_id = ? AND r.deleted = 0 ORDER BY r.id`, [batchId],
  );
  return { delivery: withPaid(row), lines };
}

export interface ProductSupplier { id: number; name: string; is_primary: number }
export const listProductSuppliers = (db: Database, productId: number) =>
  db.all<ProductSupplier>(
    `SELECT s.id, s.name, l.is_primary FROM product_suppliers l JOIN suppliers s ON s.id = l.supplier_id
     WHERE l.product_id = ? AND l.deleted = 0 AND s.deleted = 0 ORDER BY l.is_primary DESC, s.name COLLATE NOCASE`, [productId],
  );

/** Replaces a product's suppliers. The first one is the main supplier. */
export async function setProductSuppliers(db: Database, actor: Actor, productId: number, supplierIds: number[]): Promise<void> {
  requireInventory(actor);
  await db.write(async (tx) => {
    await tx.run('UPDATE product_suppliers SET deleted = 1, is_primary = 0, updated_at = ? WHERE product_id = ? AND deleted = 0', [utcNow(), productId]);
    for (const [i, supplierId] of supplierIds.entries()) {
      await tx.run(
        `INSERT INTO product_suppliers (product_id, supplier_id, is_primary, uuid, updated_at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (product_id, supplier_id) DO UPDATE SET deleted = 0, is_primary = excluded.is_primary, updated_at = excluded.updated_at`,
        [productId, supplierId, i === 0 ? 1 : 0, randomUUID(), utcNow()],
      );
    }
    await logAction(tx, actor, 'PRODUCT_SUPPLIERS', { type: 'product', id: productId });
  });
}
