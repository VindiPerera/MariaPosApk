import type { Database } from '@/db/database';
import { addToCart, billedPrice, getPriceTiers, getSellable, lineSubtotal, newLineKey, type CartLine } from './cart';
import { listCategories } from './categories';
import { nextOrderNumber, sendKot, unsentQuantity, type KotTicket } from './kot';
import { defaultPermissions, type Actor, type Role } from './permissions';
import { loadSettings } from './settings';
import { listTables, loadTableLines, writeTableOrder } from './tableOrders';
import { WAITER_PAGE } from './waiterPage';

/** The same port and addresses as the desktop, so a waiter's phone works with either one. */
export const WAITER_PORT = 8765;
const MAX_WRONG_PINS = 10;

export interface WaiterRequest { method: string; path: string; authorization: string; body: string; from: string }
export interface WaiterAnswer { status: number; body?: unknown; /** A page instead of data. */ html?: string }
export interface WaiterHooks {
  /** Changes a table's order in turn with the cashier's own changes. */
  changeTable: (tableId: number, work: () => Promise<CartLine[]>) => Promise<void>;
  onOrder: (tickets: KotTicket[]) => void;
}

const refuse = (status: number, error: string): WaiterAnswer => ({ status, body: { error } });

/** Answers waiters' phones. Prices always come from this phone, never from the waiter's. */
export function createWaiterServer(db: Database, hooks: WaiterHooks, now = Date.now) {
  let wrong: { from: string; time: number }[] = [];
  // A phone that got no answer sends the same order again. It must not reach the kitchen twice.
  const accepted = new Map<string, Promise<WaiterAnswer>>();
  const takeOnce = async (table: { id: number; number: number }, body: string): Promise<WaiterAnswer> => {
    const id = readRequestId(body);
    if (!id) return takeOrder(db, hooks, table, body);
    const before = accepted.get(id);
    if (before) return before;
    const answer = takeOrder(db, hooks, table, body);
    accepted.set(id, answer);
    if (accepted.size > 200) accepted.delete(accepted.keys().next().value!);
    if ((await answer).status !== 200) accepted.delete(id);
    return answer;
  };

  return async (request: WaiterRequest): Promise<WaiterAnswer> => {
    const path = request.path.split('?')[0];
    if (request.method === 'GET' && path === '/api/health') return { status: 200, body: { ok: true, name: 'MariaPoS' } };
    // The page itself holds nothing of the shop. Everything it shows needs the PIN.
    if (request.method === 'GET' && (path === '/' || path === '/index.html')) return { status: 200, html: WAITER_PAGE };
    // Browsers also ask for an icon. That is not someone guessing the PIN.
    if (!path.startsWith('/api/')) return refuse(404, 'Not found.');
    const settings = await loadSettings(db);
    if (settings.waiter_api_enabled !== '1' || !settings.waiter_api_pin) return refuse(503, 'Waiter phones are turned off on the main POS.');
    // Six digits could be guessed quickly without a limit. Counted per phone, so one with an old PIN does not stop the others.
    wrong = wrong.filter(({ time }) => now() - time < 60_000);
    if (wrong.filter(({ from }) => from === request.from).length >= MAX_WRONG_PINS) return refuse(429, 'Too many wrong PINs. Wait a minute.');
    if (request.authorization !== `Bearer ${settings.waiter_api_pin}`) {
      wrong.push({ from: request.from, time: now() });
      return refuse(401, 'Wrong PIN.');
    }
    if (settings.restaurant_mode !== '1' || settings.table_management_enabled !== '1') {
      return refuse(409, 'Tables are turned off on the main POS.');
    }

    if (request.method === 'GET' && path === '/api/menu') return { status: 200, body: await getMenu(db) };
    if (request.method === 'GET' && path === '/api/tables') {
      const tables = await listTables(db);
      return { status: 200, body: { tables: tables.map((t) => ({
        id: String(t.id), number: t.table_number, status: t.order_id ? 'occupied' : 'free', activeOrderId: t.order_id ? String(t.order_id) : null,
        activeItemCount: t.items, activeTotal: t.amount,
      })) } };
    }
    const match = /^\/api\/tables\/(\d+)(\/order)?$/.exec(path);
    const table = match && (await listTables(db)).find((t) => t.id === Number(match[1]));
    if (match && !table) return refuse(404, 'This table no longer exists.');
    if (table && !match![2] && request.method === 'GET') {
      const lines = await loadTableLines(db, table.id);
      return { status: 200, body: { id: String(table.id), number: table.table_number, status: lines.length ? 'occupied' : 'free', items: lines.map((l) => ({
        productId: l.product_id, name: l.product_name, quantity: l.quantity, unitPrice: billedPrice(l), subtotal: lineSubtotal(l), isUnit: l.unit !== null,
        unitLabel: l.unit ?? '', kotSentQty: l.kot_sent_qty, isParcel: l.is_parcel,
      })) } };
    }
    if (table && match![2] && request.method === 'POST') return takeOnce({ id: table.id, number: table.table_number }, request.body);
    return refuse(404, 'Not found.');
  };
}

async function getMenu(db: Database) {
  const [categories, items] = await Promise.all([
    listCategories(db),
    db.all<{ id: number; name: string; category_id: number | null; price: number; description: string | null; unit: string | null; in_stock: number }>(
      `SELECT id, name, category_id, price, description, CASE WHEN product_type = 'unit' THEN unit END AS unit,
         is_unlimited = 1 OR COALESCE(stock_quantity, 0) > 0 AS in_stock
       FROM products WHERE is_active = 1 AND deleted = 0 AND COALESCE(has_variants, 0) = 0 ORDER BY name COLLATE NOCASE`,
    ),
  ]);
  return {
    categories: categories.map((c) => ({ id: String(c.id), label: c.name })),
    items: items.map((p) => ({
      id: String(p.id), name: p.name, category: p.category_id ? String(p.category_id) : '', price: p.price, description: p.description ?? '',
      unit: p.unit ?? '', inStock: !!p.in_stock, imageUrl: null,
    })),
  };
}

interface Wanted { productId: number; quantity: number; note: string }

function readOrder(body: string): Wanted[] {
  let items: unknown;
  try { items = (JSON.parse(body) as { items?: unknown }).items; } catch { return []; }
  if (!Array.isArray(items)) return [];
  return items.slice(0, 200).map((raw: Record<string, unknown> | null) => ({
    productId: Number(raw?.productId), quantity: Number(raw?.quantity), note: typeof raw?.note === 'string' ? raw.note.trim().slice(0, 120) : '',
  }));
}

function readRequestId(body: string): string {
  try {
    const { requestId } = JSON.parse(body) as { requestId?: unknown };
    return typeof requestId === 'string' ? requestId.slice(0, 64) : '';
  } catch { return ''; }
}

/** The person whose shift is open: orders from waiters count as theirs. */
async function getHost(db: Database): Promise<Actor | null> {
  const user = await db.get<{ id: number; username: string; role: Role }>(
    `SELECT u.id, u.username, u.role FROM shifts s JOIN users u ON u.id = s.user_id
     WHERE s.status = 'open' AND s.deleted = 0 ORDER BY s.id DESC LIMIT 1`,
  );
  return user && { ...user, permissions: defaultPermissions(user.role) };
}

async function takeOrder(db: Database, hooks: WaiterHooks, table: { id: number; number: number }, body: string): Promise<WaiterAnswer> {
  const wanted = readOrder(body);
  if (!wanted.length) return refuse(400, 'The order is empty.');
  const host = await getHost(db);
  if (!host) return refuse(409, 'No shift is open on the main POS. Ask the cashier to start one.');

  let tickets: KotTicket[] = [];
  let orderNumber = 0;
  let added: CartLine[] = [];
  try {
    await hooks.changeTable(table.id, async () => {
      const saved = await loadTableLines(db, table.id);
      for (const { productId, quantity, note } of wanted) {
        const product = Number.isInteger(productId) ? await getSellable(db, productId) : null;
        if (!product) throw new Error('A product on this order is no longer sold. Refresh the menu.');
        if (!(quantity > 0 && quantity <= 9999) || (product.unit === null && !Number.isInteger(quantity))) {
          throw new Error(`Check the quantity of ${product.name}.`);
        }
        // Checks the stock against everything on the table, and splits by price like the cashier's screen
        const all = [...saved, ...added];
        const before = new Map(all.map((l) => [l.key, l.quantity]));
        const lines = addToCart(all, product, quantity, await getPriceTiers(db, productId));
        const extra = lines.flatMap((l) => {
          const more = l.quantity - (before.get(l.key) ?? 0);
          return more > 0 ? [{ ...l, key: newLineKey(), quantity: more, kot_sent_qty: 0, product_name: note ? `${product.name} (Note: ${note})` : product.name }] : [];
        });
        added = [...added, ...extra];
      }
      const fresh = new Set(added.map((l) => l.key));
      const lines = [...saved, ...added];
      if (!added.some((l) => unsentQuantity(l) > 0)) {
        // Nothing for the kitchen, such as a bottle of water
        const kept = lines.map((l) => (fresh.has(l.key) ? { ...l, kot_sent_qty: l.quantity } : l));
        orderNumber = await db.write(async (tx) => { await writeTableOrder(tx, host, table.id, kept); return nextOrderNumber(tx); });
        return kept;
      }
      const sent = await sendKot(db, host, lines, table, { only: (l) => fresh.has(l.key) });
      tickets = sent.tickets;
      orderNumber = tickets[0].order_number;
      return sent.lines;
    });
  } catch (error) {
    // Nothing was saved. The waiter sees why and can change the order.
    return refuse(422, error instanceof Error ? error.message : 'The order could not be saved.');
  }
  if (tickets.length) hooks.onOrder(tickets);
  return { status: 200, body: {
    table: { id: String(table.id), number: table.number, status: 'occupied' },
    order: {
      orderNumber, kotNumber: tickets[0]?.kot_number ?? null, subtotal: added.reduce((sum, l) => sum + lineSubtotal(l), 0),
      items: added.map((l) => ({ name: l.product_name, quantity: l.quantity, unitPrice: billedPrice(l), subtotal: lineSubtotal(l) })),
    },
    printed: false, rejected: [],
  } };
}
