import { randomUUID } from 'expo-crypto';
import type { Database } from '@/db/database';
import type { SqlDriver, SqlValue } from '@/db/types';
import { addBatch, applyRemoteStock, OPENING_STOCK_TIME } from '../stock';
import { CloudFault } from '../license';
import { utcNow } from '../time';
import { SEED_TIME, type Row } from './push';

/** Changes that add to or take from stock. Everything else is a row whose newest version wins. */
const STOCK_KEYS = ['stock_adjustments', 'stock_history', 'grr_sessions'] as const;
/** In the order they are saved: a row always comes after the rows it points to. */
const OTHER_KEYS = [
  'suppliers', 'tax_classes', 'customers', 'expense_categories', 'bank_accounts', 'product_suppliers', 'supplier_credit_bills',
  'supplier_credit_payments', 'customer_credit_bills', 'customer_credit_payments', 'expense_range_plans', 'expenses', 'bank_entries',
  'bank_cheques', 'bank_cheque_events',
] as const;
/**
 * Parts that can go wrong without stopping the rest, as on the desktop. Inside one group a row points to rows of the
 * list before it, so what follows a failed list waits for the next sync as well.
 */
const GROUPS: readonly (typeof OTHER_KEYS)[number][][] = [
  ['customers', 'customer_credit_bills', 'customer_credit_payments'], ['expense_categories', 'expense_range_plans', 'expenses'],
  ['bank_accounts', 'bank_entries', 'bank_cheques', 'bank_cheque_events'], ['product_suppliers'], ['supplier_credit_bills', 'supplier_credit_payments'],
];
/** Products and stock depend on these, so without them nothing is saved. */
const NEEDED = ['suppliers', 'tax_classes'] as const;
export type Key = (typeof STOCK_KEYS)[number] | (typeof OTHER_KEYS)[number] | 'products';

export type Fetch = (path: string) => Promise<Record<string, unknown>>;
/** Lists that could not be downloaded, with the time their next download must start from. */
export type Late = Partial<Record<Key, string>>;
export interface Changes { rows: Record<Key, Row[]>; variants: Row | null; serverTime: string; late: Late; steps: Record<string, string> }

/**
 * The cloud stamps a row when an upload starts, but shows it only when that upload is finished. So a row can turn up
 * with a time that was already read. Every download starts this much earlier; rows that are already here change nothing.
 */
const OVERLAP_MS = 5 * 60_000;
export const earlier = (time: string) => utcNow(new Date(Math.max(0, Date.parse(`${time}Z`) - OVERLAP_MS)));

/** Downloads everything that changed since `since`, and a little before it. Lists that failed last time start from where they stopped. */
export async function fetchChanges(get: Fetch, lastTime: string, lateBefore: Late = {}): Promise<Changes> {
  const since = earlier(lastTime);
  const read = async (key: Key, from: string) => {
    const data = await get(`${key.replace(/_/g, '-')}/changes?since=${encodeURIComponent(from)}`);
    const rows = data[key];
    if (data.status !== 'ok' || !Array.isArray(rows) || typeof data.server_time !== 'string') throw new CloudFault('The cloud sent an unexpected answer.');
    return { data, rows: rows as Row[], time: data.server_time };
  };
  const readStock = async (from: string) => {
    const answers = [];
    for (const key of STOCK_KEYS) answers.push({ key, ...(await read(key, from)) });
    return answers;
  };

  const rows = Object.fromEntries([...STOCK_KEYS, ...OTHER_KEYS, 'products'].map((k) => [k, []])) as unknown as Record<Key, Row[]>;
  const first = await readStock(since);
  const serverTime = first[0].time;
  for (const { key, rows: found } of first) rows[key] = found;
  let checkFrom = earlier(serverTime);
  let products = await read('products', since);
  // A new product arrives with its stock already added up. We must know exactly which changes that number includes,
  // so look again: if stock moved while we were reading, read the products once more.
  for (let tries = 0; ; tries += 1) {
    const again = await readStock(checkFrom);
    let moved = false;
    for (const { key, rows: found } of again) {
      const id = key === 'grr_sessions' ? 'batch_id' : 'uuid';
      const known = new Set(rows[key].map((r) => r[id]));
      const fresh = found.filter((r) => !known.has(r[id]));
      moved ||= fresh.length > 0;
      rows[key] = [...rows[key], ...fresh];
    }
    if (!moved) break;
    if (tries === 4) throw new Error('Other devices are very busy right now. Sync will try again soon.');
    checkFrom = earlier(again[0].time);
    products = await read('products', since);
  }
  rows.products = products.rows;
  for (const key of NEEDED) rows[key] = (await read(key, since)).rows;
  const steps: Record<string, string> = Object.fromEntries(['products', ...STOCK_KEYS, ...NEEDED].map((key) => [key, 'ok']));
  const late: Late = {};
  for (const group of GROUPS) {
    let broken = '';
    for (const key of group) {
      const from = lateBefore[key] ?? since;
      if (!broken) {
        try {
          rows[key] = (await read(key, from)).rows;
          steps[key] = 'ok';
          continue;
        } catch (error) {
          if (!(error instanceof CloudFault)) throw error; // no connection, or signed out
          broken = error.message;
          steps[key] = broken;
        }
      } else steps[key] = 'Waits for the one before it.';
      late[key] = from;
    }
  }
  const settings = products.data.settings;
  return { rows, variants: settings && typeof settings === 'object' ? (settings as Row) : null, serverTime, late, steps };
}

const text = (value: unknown): string | null => (value === null || value === undefined || value === '' ? null : String(value));
const str = (value: unknown) => text(value) ?? '';
const num = (value: unknown) => { const n = Number(value); return Number.isFinite(n) ? n : 0; };
const flag = (value: unknown) => (value === true || value === 1 || value === '1' ? 1 : 0);
const json = (value: unknown): string | null => {
  if (!value || (typeof value === 'object' && !Object.keys(value).length)) return null;
  return typeof value === 'string' ? value : JSON.stringify(value);
};
const isStamp = (value: unknown): value is string => typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d$/.test(value);

type Columns = Record<string, SqlValue>;

/** Saves the row when it is newer than ours. Keeps its own time, so it is not sent back as if we had changed it. */
async function saveNewest(tx: SqlDriver, table: string, row: Row, columns: () => Promise<Columns | null> | Columns | null, addNew = true): Promise<{ id: number; added: boolean } | null> {
  const uuid = str(row.uuid);
  if (!uuid || !isStamp(row.updated_at)) return null;
  const mine = await tx.get<{ id: number; updated_at: string | null }>(`SELECT id, updated_at FROM ${table} WHERE uuid = ?`, [uuid]);
  if (mine ? !!mine.updated_at && row.updated_at <= mine.updated_at : flag(row.deleted) || !addNew) return null;
  const values = await columns();
  if (!values) return null;
  const all: Columns = { ...values, deleted: flag(row.deleted), updated_at: row.updated_at };
  const names = Object.keys(all);
  if (mine) {
    await tx.run(`UPDATE ${table} SET ${names.map((n) => `${n} = ?`).join(', ')} WHERE id = ?`, [...Object.values(all), mine.id]);
    return { id: mine.id, added: false };
  }
  const { lastInsertRowId } = await tx.run(
    `INSERT INTO ${table} (${names.join(', ')}, uuid) VALUES (${names.map(() => '?').join(', ')}, ?)`, [...Object.values(all), uuid],
  );
  return { id: lastInsertRowId, added: true };
}

const idOf = async (tx: SqlDriver, table: string, uuid: unknown): Promise<number | null> => {
  const key = text(uuid);
  return key ? (await tx.get<{ id: number }>(`SELECT id FROM ${table} WHERE uuid = ?`, [key]))?.id ?? null : null;
};

async function categoryId(tx: SqlDriver, value: unknown): Promise<number | null> {
  const name = str(value).trim();
  if (!name) return null;
  const found = await tx.get<{ id: number }>('SELECT id FROM categories WHERE name = ?1 COLLATE NOCASE ORDER BY name = ?1 DESC LIMIT 1', [name]);
  if (found) return found.id;
  return (await tx.run('INSERT INTO categories (name, uuid, updated_at) VALUES (?, ?, ?)', [name, randomUUID(), utcNow()])).lastInsertRowId;
}

/** Payments need a person. Those made on another device belong to this hidden user, who can never sign in. */
async function cloudUser(tx: SqlDriver): Promise<number> {
  const found = await tx.get<{ id: number }>("SELECT id FROM users WHERE username = 'cloud_sync'");
  if (found) return found.id;
  return (await tx.run(
    "INSERT INTO users (username, password, full_name, role, is_active, deleted, uuid, updated_at) VALUES ('cloud_sync', '', 'Other device', 'others', 0, 1, ?, ?)",
    [randomUUID(), utcNow()],
  )).lastInsertRowId;
}

/** Cloud-made notes say who took the payment, because the person is not on this phone. */
const remoteNote = (row: Row) => [str(row.notes), `(other device${text(row.cashier) ? `: ${str(row.cashier)}` : ''})`].filter(Boolean).join(' ');

async function accountId(tx: SqlDriver, uuid: unknown): Promise<number | null> {
  const key = text(uuid);
  if (!key) return null;
  const found = await idOf(tx, 'bank_accounts', key);
  if (found) return found;
  // Its details arrive later and replace this, because of the old date
  return (await tx.run("INSERT INTO bank_accounts (account_type, name, uuid, updated_at) VALUES ('bank', ?, ?, ?)", [`Account ${key.slice(0, 8)}`, key, SEED_TIME])).lastInsertRowId;
}

type Save = (tx: SqlDriver, row: Row) => Promise<unknown>;

const SAVE: Record<(typeof OTHER_KEYS)[number], Save> = {
  suppliers: (tx, r) => saveNewest(tx, 'suppliers', r, () => ({
    name: str(r.name), contact_person: str(r.contact_person), phone: str(r.phone), email: str(r.email), address: str(r.address), notes: str(r.notes),
    is_active: flag(r.is_active),
  })),
  tax_classes: async (tx, r) => {
    // Every device starts with its own "No Tax". Treat ours as the same one instead of showing it twice.
    if (!flag(r.deleted) && !(await idOf(tx, 'tax_classes', r.uuid))) {
      const same = await tx.get<{ id: number }>(
        'SELECT id FROM tax_classes WHERE updated_at = ? AND name = ? AND rate = ? AND deleted = 0', [SEED_TIME, str(r.name), num(r.rate)],
      );
      if (same) await tx.run('UPDATE tax_classes SET uuid = ? WHERE id = ?', [str(r.uuid), same.id]);
    }
    await saveNewest(tx, 'tax_classes', r, () => ({
      name: str(r.name), rate: num(r.rate), split_mode: r.split_mode === 'cgst_sgst' ? 'cgst_sgst' : 'none', is_default: flag(r.is_default),
    }));
  },
  // Points stay with the device that gave them, as on the desktop
  customers: (tx, r) => saveNewest(tx, 'customers', r, () => ({
    name: str(r.name), phone: text(r.phone), email: str(r.email), address: str(r.address), notes: str(r.notes),
  })),
  expense_categories: (tx, r) => saveNewest(tx, 'expense_categories', r, async () => {
    // Names must differ here, but two devices can each make their own "Rent"
    const base = str(r.name);
    let name = base;
    for (let n = 2; await tx.get('SELECT 1 AS found FROM expense_categories WHERE name = ? AND uuid IS NOT ?', [name, str(r.uuid)]); n += 1) name = `${base} (${n})`;
    return { name };
  }),
  bank_accounts: (tx, r) => saveNewest(tx, 'bank_accounts', r, () => ({
    account_type: r.account_type === 'cash' ? 'cash' : 'bank', name: str(r.name) || 'Account', bank_name: str(r.bank_name), branch: str(r.branch),
    account_number: str(r.account_number), holder_name: str(r.holder_name), opening_balance: num(r.opening_balance), opening_date: text(r.opening_date),
    notes: str(r.notes), is_active: flag(r.is_active), is_system: flag(r.is_system),
  })),
  product_suppliers: async (tx, r) => {
    const product = await idOf(tx, 'products', r.product_uuid);
    const supplier = await idOf(tx, 'suppliers', r.supplier_uuid);
    if (!product || !supplier) return;
    const saved = await saveNewest(tx, 'product_suppliers', r, async () => {
      const same = await tx.get('SELECT 1 AS found FROM product_suppliers WHERE product_id = ? AND supplier_id = ? AND uuid IS NOT ?', [product, supplier, str(r.uuid)]);
      return same ? null : { product_id: product, supplier_id: supplier, is_primary: flag(r.is_primary) };
    });
    if (saved && flag(r.is_primary) && !flag(r.deleted)) await tx.run('UPDATE product_suppliers SET is_primary = 0 WHERE product_id = ? AND id != ?', [product, saved.id]);
  },
  supplier_credit_bills: async (tx, r) => {
    const supplier = await idOf(tx, 'suppliers', r.supplier_uuid);
    if (!supplier || !(await tx.get('SELECT 1 AS found FROM stock_receipts WHERE batch_id = ?', [str(r.batch_id)]))) return;
    await saveNewest(tx, 'supplier_credit_bills', r, () => ({
      batch_id: str(r.batch_id), supplier_id: supplier, total_amount: num(r.total_amount), paid_amount: num(r.paid_amount),
      remaining_amount: num(r.remaining_amount), status: str(r.status) || 'pending',
    }));
  },
  supplier_credit_payments: (tx, r) => savePayment(tx, 'supplier_credit', r),
  // A bill belongs to the device that made the sale, and sales are not downloaded. So only bills already here change.
  customer_credit_bills: (tx, r) => saveNewest(tx, 'credit_bills', r, () => ({
    total_amount: num(r.total_amount), paid_amount: num(r.paid_amount), remaining_amount: num(r.remaining_amount), status: str(r.status) || 'pending',
  }), false),
  customer_credit_payments: (tx, r) => savePayment(tx, 'credit', r),
  expense_range_plans: (tx, r) => saveNewest(tx, 'expense_range_plans', r, async () => ({
    category_id: await idOf(tx, 'expense_categories', r.category_uuid), purpose: str(r.purpose), range_type: str(r.range_type),
    amount_per_period: num(r.amount_per_period), start_date: str(r.start_date), end_date: str(r.end_date), total_periods: num(r.total_periods),
    status: str(r.status) || 'active', notes: str(r.notes),
  })),
  expenses: (tx, r) => saveNewest(tx, 'expenses', r, async () => ({
    category_id: await idOf(tx, 'expense_categories', r.category_uuid), description: str(r.description), amount: num(r.amount),
    expense_date: str(r.expense_date).slice(0, 10), notes: str(r.notes), plan_uuid: text(r.plan_uuid), plan_seq: r.plan_seq === null || r.plan_seq === undefined ? null : num(r.plan_seq),
  })),
  bank_entries: (tx, r) => saveNewest(tx, 'bank_entries', r, async () => {
    const account = await accountId(tx, r.account_uuid);
    return account === null ? null : {
      account_id: account, entry_date: str(r.entry_date), entry_type: str(r.entry_type) || 'deposit', direction: str(r.direction), amount: num(r.amount),
      reference: str(r.reference), description: str(r.description), source: str(r.source) || 'manual', source_ref: str(r.source_ref),
      transfer_uuid: text(r.transfer_uuid), cashier: text(r.cashier),
    };
  }),
  bank_cheques: async (tx, r) => {
    if (r.direction !== 'received' && r.direction !== 'issued') return;
    const direction = r.direction;
    const status = str(r.status) || 'pending';
    const saved = await saveNewest(tx, 'bank_cheques', r, async () => ({
      direction, source_type: str(r.source_type) || 'manual', source_uuid: text(r.source_uuid), party: str(r.party), cheque_no: str(r.cheque_no),
      bank_name: str(r.bank_name), cheque_date: text(r.cheque_date), amount: num(r.amount), status, account_id: await accountId(tx, r.account_uuid),
      entry_uuid: text(r.entry_uuid), settled_date: text(r.settled_date), notes: str(r.notes),
    }));
    if (!saved || r.source_type !== 'supplier_payment') return;
    const own = status === 'bounced' ? 'cancelled' : status;
    await tx.run('UPDATE supplier_payments SET status = ?1, updated_at = ?2 WHERE uuid = ?3 AND deleted = 0 AND status != ?1', [own, str(r.updated_at), text(r.source_uuid)]);
  },
  bank_cheque_events: async (tx, r) => {
    if (!text(r.uuid) || !text(r.cheque_uuid) || !text(r.action)) return;
    await tx.run(
      `INSERT OR IGNORE INTO bank_cheque_events (uuid, cheque_uuid, action, status_after, amount, account_name, user_name, note, event_at, updated_at, deleted)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [str(r.uuid), str(r.cheque_uuid), str(r.action), text(r.status_after), num(r.amount), str(r.account_name), str(r.user_name), str(r.note),
        str(r.event_at), str(r.updated_at), flag(r.deleted)],
    );
  },
};

/** The bill's own totals arrive with the bill, so a payment is only listed under it. */
async function savePayment(tx: SqlDriver, table: 'credit' | 'supplier_credit', r: Row) {
  const bill = await idOf(tx, `${table}_bills`, r.credit_bill_uuid);
  if (!bill || !text(r.uuid) || !isStamp(r.updated_at) || (await idOf(tx, `${table}_payments`, r.uuid))) return;
  await tx.run(
    `INSERT INTO ${table}_payments (credit_bill_id, amount, payment_method, user_id, notes, payment_date, uuid, updated_at)
     VALUES (?1, ?2, ?3, ?4, ?5, datetime(?7, 'localtime'), ?6, ?7)`,
    [bill, num(r.amount), str(r.payment_method) || 'cash', await cloudUser(tx), remoteNote(r), str(r.uuid), r.updated_at],
  );
}

interface Move { uuid: string; quantity: number; type: string; reason: string | null; updatedAt: string }

async function saveProduct(tx: SqlDriver, r: Row, moves: Map<string, Move[]>) {
  const before = await tx.get<{ price: number; cost: number | null }>('SELECT price, cost FROM products WHERE uuid = ?', [str(r.uuid)]);
  const price = num(r.price);
  const cost = num(r.cost);
  const saved = await saveNewest(tx, 'products', r, async () => {
    const barcode = flag(r.deleted) ? null : text(r.barcode);
    // Barcodes must differ. Losing this one is better than losing the product.
    const taken = barcode && (await tx.get('SELECT 1 AS found FROM products WHERE barcode = ? AND uuid IS NOT ?', [barcode, str(r.uuid)]));
    return {
      name: str(r.name), barcode: taken ? null : barcode, category_id: await categoryId(tx, r.category), price, cost, wholesale_price: num(r.wholesale_price),
      min_stock_level: num(r.min_stock_level), discount_type: str(r.discount_type) || 'none', discount_value: num(r.discount_value),
      is_unlimited: flag(r.is_unlimited), product_type: str(r.product_type) || 'normal', unit: text(r.unit), expire_date: text(r.expire_date)?.slice(0, 10) ?? null,
      is_active: flag(r.deleted) ? 0 : flag(r.is_active), tax_class_id: await idOf(tx, 'tax_classes', r.tax_class_uuid), hsn_sac_code: text(r.hsn_sac_code),
      has_variants: flag(r.has_variants), parent_uuid: text(r.parent_uuid), variant_options: json(r.variant_options), variant_attributes: json(r.variant_attributes),
      variant_label: text(r.variant_label),
      // Only for a new product. After that, stock changes come one by one.
      ...(before ? {} : { stock_quantity: num(r.stock_quantity) }),
    };
  });
  if (!saved) return;
  if (saved.added) {
    const stock = num(r.stock_quantity);
    if (stock > 0 && !flag(r.is_unlimited)) await addBatch(tx, saved.id, stock, cost, price, OPENING_STOCK_TIME);
    for (const m of moves.get(str(r.uuid)) ?? []) await applyRemoteStock(tx, { ...m, productId: saved.id, counted: true });
    return;
  }
  for (const [column, old, now] of [['unit_price', before?.price, price], ['unit_cost', before?.cost, cost]] as const) {
    if (old !== now) {
      await tx.run(`UPDATE stock_batches SET ${column} = ?, updated_at = ? WHERE product_id = ? AND quantity_remaining > 0 AND deleted = 0`, [now, utcNow(), saved.id]);
    }
  }
}

async function saveDelivery(tx: SqlDriver, session: Row) {
  const batchId = text(session.batch_id);
  const lines = Array.isArray(session.lines) ? (session.lines as Row[]) : [];
  if (!batchId || (await tx.get('SELECT 1 AS found FROM stock_receipts WHERE batch_id = ?', [batchId]))) return;
  const supplier = await idOf(tx, 'suppliers', session.supplier_uuid);
  if (!supplier) return;
  let firstReceipt = 0;
  for (const l of lines) {
    const product = await idOf(tx, 'products', l.product_uuid);
    if (!product || !isStamp(l.updated_at) || !text(l.uuid) || flag(l.deleted)) continue;
    const receivedAt = str(l.received_at) || l.updated_at.replace('T', ' ');
    const cost = num(l.unit_cost);
    const { lastInsertRowId } = await tx.run(
      `INSERT INTO stock_receipts (supplier_id, product_id, quantity, unit_cost, unit_price, total_cost, payment_method, reference_number, grn_number, notes,
         received_at, batch_id, updated_at, uuid) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [supplier, product, num(l.quantity), cost, num(l.unit_price), num(l.total_cost), str(l.payment_method) || 'cash', str(l.reference_number),
        `GRN-${batchId.slice(0, 8)}`, str(l.notes), receivedAt, batchId, l.updated_at, str(l.uuid)],
    );
    firstReceipt ||= lastInsertRowId;
    const added = await applyRemoteStock(tx, {
      productId: product, quantity: num(l.quantity), type: 'addition', reason: 'Received on another device', uuid: str(l.uuid), updatedAt: l.updated_at,
      batch: { receiptId: lastInsertRowId, receivedAt, lot: null, expiry: null, cost, price: num(l.unit_price) },
    });
    // The cloud changes the cost without marking the product as edited, so it is done here as well
    if (added && cost > 0) await tx.run('UPDATE products SET cost = ? WHERE id = ?', [cost, product]);
  }
  const payment = session.payment as Row | null;
  if (firstReceipt && payment && text(payment.uuid) && !(await idOf(tx, 'supplier_payments', payment.uuid))) {
    const method = str(payment.payment_method);
    const status = str(payment.status);
    await tx.run(
      `INSERT INTO supplier_payments (supplier_id, stock_receipt_id, amount, payment_method, status, notes, payment_date, updated_at, uuid)
       SELECT ?1, id, ?2, ?3, ?4, ?5, received_at, ?6, ?7 FROM stock_receipts WHERE id = ?8`,
      [supplier, num(payment.amount), ['cash', 'card', 'bank_transfer', 'cheque'].includes(method) ? method : 'cash',
        ['pending', 'cleared', 'cancelled'].includes(status) ? status : 'cleared', str(payment.notes), str(payment.updated_at), str(payment.uuid), firstReceipt],
    );
  }
  const bill = session.credit_bill as Row | null;
  if (firstReceipt && bill) await SAVE.supplier_credit_bills(tx, { ...bill, batch_id: batchId, supplier_uuid: session.supplier_uuid });
}

/**
 * Saves the downloaded rows, some at a time so billing never waits long. Stopping halfway is safe: every row
 * can be saved again without changing the result. Returns how many rows of each list could not be saved.
 */
export async function saveChanges(db: Database, { rows, variants }: Pick<Changes, 'rows' | 'variants'>): Promise<Partial<Record<Key, number>>> {
  const failed: Partial<Record<Key, number>> = {};
  const each = async (key: Key, list: Row[], save: Save) => {
    for (let at = 0; at < list.length; at += 100) {
      await db.write(async (tx) => {
        for (const row of list.slice(at, at + 100)) {
          await tx.exec('SAVEPOINT sync_row');
          try {
            await save(tx, row);
          } catch {
            // One bad row must not stop the rest
            await tx.exec('ROLLBACK TO sync_row');
            failed[key] = (failed[key] ?? 0) + 1;
          }
          await tx.exec('RELEASE sync_row');
        }
      });
    }
  };

  const changesOf = (key: 'stock_adjustments' | 'stock_history') => rows[key].filter((r) => !flag(r.deleted) && text(r.uuid) && isStamp(r.updated_at));
  const toMove = (r: Row): Move => ({ uuid: str(r.uuid), quantity: num(r.quantity_change), type: str(r.change_type), reason: text(r.reason), updatedAt: str(r.updated_at) });
  const moves = new Map<string, Move[]>();
  const remember = (product: unknown, move: Move) => moves.set(str(product), [...(moves.get(str(product)) ?? []), move]);
  for (const r of [...changesOf('stock_adjustments'), ...changesOf('stock_history')]) remember(r.product_uuid, toMove(r));
  for (const session of rows.grr_sessions) {
    for (const l of (Array.isArray(session.lines) ? session.lines : []) as Row[]) {
      if (flag(l.deleted) || !text(l.uuid) || !isStamp(l.updated_at)) continue;
      remember(l.product_uuid, { uuid: str(l.uuid), quantity: num(l.quantity), type: 'addition', reason: 'Received on another device', updatedAt: l.updated_at });
    }
  }

  const before = ['suppliers', 'tax_classes', 'customers', 'expense_categories', 'bank_accounts'] as const;
  for (const key of before) await each(key, rows[key], SAVE[key]);
  if (rows.tax_classes.length) {
    // Exactly one default: the one chosen last
    await db.run(`UPDATE tax_classes SET is_default = (id = (
      SELECT id FROM tax_classes WHERE deleted = 0 ORDER BY is_default DESC, updated_at DESC, id LIMIT 1))`);
  }
  await each('products', rows.products, (tx, row) => saveProduct(tx, row, moves));
  await db.run(
    `UPDATE products SET parent_id = (SELECT p.id FROM products p WHERE p.uuid = products.parent_uuid)
     WHERE parent_uuid IS NOT NULL AND parent_id IS NOT (SELECT p.id FROM products p WHERE p.uuid = products.parent_uuid)`,
  );
  // Our own deliveries come back too; they are already here under the same batch id
  await each('grr_sessions', [...rows.grr_sessions].sort((a, b) => (deliveredAt(a) < deliveredAt(b) ? -1 : 1)), saveDelivery);
  for (const key of ['stock_adjustments', 'stock_history'] as const) {
    await each(key, changesOf(key), async (tx, row) => {
      const productId = await idOf(tx, 'products', row.product_uuid);
      if (productId) await applyRemoteStock(tx, { ...toMove(row), productId });
    });
  }
  for (const key of OTHER_KEYS) if (!(before as readonly string[]).includes(key)) await each(key, rows[key], SAVE[key]);

  if (variants && isStamp(variants.variants_enabled_updated_at)) {
    const time = variants.variants_enabled_updated_at;
    await db.write(async (tx) => {
      const mine = await tx.get<{ value: string }>("SELECT value FROM app_settings WHERE key = 'variants_enabled_updated_at'");
      if (mine && mine.value >= time) return;
      await tx.run(
        "INSERT OR REPLACE INTO app_settings (key, value) VALUES ('variants_enabled', ?), ('variants_enabled_updated_at', ?)", [variants.variants_enabled ? '1' : '0', time],
      );
    });
  }
  return failed;
}

const deliveredAt = (session: Row) => str((session.lines as Row[] | undefined)?.[0]?.received_at);
