import type { Database } from '@/db/database';
import type { SqlDriver } from '@/db/types';
import type { CartLine, OrderType } from './cart';
import { round6 } from './numbers';
import type { Actor } from './permissions';
import { requireShift } from './shifts';
import { writeTableOrder } from './tableOrders';
import { utcNow } from './time';

export interface KotItem { product_name: string; quantity: number; is_unit: boolean; unit_label: string; is_parcel: boolean }
/** Parts of the kitchen that can get a ticket of their own. */
export type KotSection = 'BUNS' | 'BEVERAGES' | 'KITCHEN';
export const KOT_SECTIONS: { value: KotSection; label: string }[] = [
  { value: 'KITCHEN', label: 'Kitchen' }, { value: 'BUNS', label: 'Buns' }, { value: 'BEVERAGES', label: 'Beverages' },
];
export type SectionMap = Record<string, KotSection>;

/** The setting `kot_category_sections`: which section makes the products of a category. */
export function readSections(saved: string | null | undefined): SectionMap {
  try {
    const map = JSON.parse(saved || '{}') as Record<string, unknown>;
    return Object.fromEntries(Object.entries(map ?? {}).filter((e): e is [string, KotSection] => KOT_SECTIONS.some((s) => s.value === e[1])));
  } catch { return {}; }
}
/** Tickets are only separate once a category was given to Buns or Beverages. */
export const splitsTickets = (map: SectionMap) => Object.values(map).some((s) => s !== 'KITCHEN');

/** A category nobody chose a section for goes by its name, as on the desktop. */
function sectionOf(map: SectionMap, category: { id: number | null; name: string | null } | undefined): KotSection {
  const name = (category?.name ?? '').toLowerCase();
  return map[String(category?.id)] ?? (name.includes('bun') ? 'BUNS' : name.includes('beverage') || name.includes('drink') ? 'BEVERAGES' : 'KITCHEN');
}

export interface KotTicket {
  id: number;
  kot_number: number;
  order_number: number;
  table_number: number | null;
  items: KotItem[];
  /** '' when everything is on one ticket. */
  section: KotSection | '';
  order_type: OrderType | '';
  /** Local time. */
  time: string;
  cashier: string;
}

export const formatOrderNumber = (value: number) => String(value).padStart(2, '0');
/** An amount from the calculator is nothing the kitchen can make, and neither is a product that is marked so. */
export const unsentQuantity = (line: CartLine) => (line.custom || line.no_kot ? 0 : Math.max(round6(line.quantity - line.kot_sent_qty), 0));

/**
 * Records a kitchen ticket with only what the kitchen does not have yet, and marks it as sent. When the shop uses
 * separate tickets, Buns, Beverages and Kitchen each get one, with the same order number.
 * Every time something is sent, it gets the next order number of the day. With `only`, other unsent lines stay unsent.
 */
export async function sendKot(
  db: Database, actor: Actor, lines: CartLine[], table: { id: number; number: number } | null,
  { only = () => true, orderType }: { only?: (line: CartLine) => boolean; orderType?: OrderType } = {},
): Promise<{ tickets: KotTicket[]; lines: CartLine[] }> {
  const unsent = lines.filter((l) => only(l) && unsentQuantity(l) > 0);
  if (!unsent.length) throw new Error('The kitchen already has everything in this order.');
  const sent = lines.map((l) => (only(l) ? { ...l, kot_sent_qty: l.quantity } : l));
  const ids = await db.write(async (tx) => {
    const shift = await requireShift(tx, actor.id);
    const groups = await groupBySection(tx, unsent);
    const orderId = table ? await writeTableOrder(tx, actor, table.id, sent) : null;
    const orderNumber = await nextOrderNumber(tx);
    const added: number[] = [];
    for (const [section, group] of groups) {
      // Takeaway and delivery orders are packed anyway
      const items = group.map((l): KotItem => ({
        product_name: l.product_name, quantity: unsentQuantity(l), is_unit: l.unit !== null, unit_label: l.unit ?? '', is_parcel: !!table && l.is_parcel,
      }));
      await tx.run('UPDATE shifts SET kot_counter = COALESCE(kot_counter, 0) + 1 WHERE id = ?', [shift.id]);
      const { lastInsertRowId } = await tx.run(
        `INSERT INTO kot_tickets (table_order_id, shift_id, kot_number, order_number, table_number, items_json, printed_at, order_type, section)
         SELECT ?, id, kot_counter, ?, ?, ?, ?, ?, ? FROM shifts WHERE id = ?`,
        [orderId, orderNumber, table?.number ?? null, JSON.stringify(items), utcNow(), table ? 'dine_in' : orderType ?? '', section, shift.id],
      );
      added.push(lastInsertRowId);
    }
    return added;
  });
  const tickets: KotTicket[] = [];
  for (const id of ids) tickets.push((await listKots(db, { id }))[0]);
  return { tickets, lines: sent };
}

async function groupBySection(tx: SqlDriver, lines: CartLine[]): Promise<[KotSection | '', CartLine[]][]> {
  const map = readSections((await tx.get<{ value: string }>("SELECT value FROM app_settings WHERE key = 'kot_category_sections'"))?.value);
  if (!splitsTickets(map)) return [['', lines]];
  const ids = [...new Set(lines.map((l) => l.product_id))];
  const rows = await tx.all<{ product: number; id: number | null; name: string | null }>(
    `SELECT p.id AS product, c.id, c.name FROM products p LEFT JOIN categories c ON c.id = p.category_id WHERE p.id IN (${ids.map(() => '?').join(', ')})`, ids);
  const categories = new Map(rows.map((r) => [r.product, r]));
  return (['BUNS', 'BEVERAGES', 'KITCHEN'] as const)
    .map((section): [KotSection, CartLine[]] => [section, lines.filter((l) => sectionOf(map, categories.get(l.product_id)) === section)])
    .filter(([, group]) => group.length);
}

/** Starts again at 1 every day. Kept in app_settings under the desktop's keys. */
export async function nextOrderNumber(tx: SqlDriver): Promise<number> {
  const row = await tx.get<{ today: string; day: string | null; n: string | null }>(
    `SELECT date('now', 'localtime') AS today, (SELECT value FROM app_settings WHERE key = 'order_number_date') AS day,
       (SELECT value FROM app_settings WHERE key = 'order_number_counter') AS n`,
  );
  const next = row!.day === row!.today ? (Number(row!.n) || 0) + 1 : 1;
  await tx.run(
    "INSERT OR REPLACE INTO app_settings (key, value) VALUES ('order_number_date', ?), ('order_number_counter', ?)",
    [row!.today, String(next)],
  );
  return next;
}

export interface KotFilter {
  id?: number;
  /** Only tickets of this person's shifts. */
  userId?: number;
  /** Order number, table or cashier. */
  search?: string;
  /** Days as YYYY-MM-DD, both included. */
  from?: string;
  to?: string;
  limit?: number;
}

export async function listKots(db: Database, { id, userId, search = '', from, to, limit = 100 }: KotFilter = {}): Promise<KotTicket[]> {
  const words = search.trim().replace(/^#/, '');
  const number = /^\d+$/.test(words) ? Number(words) : null;
  const rows = await db.all<Omit<KotTicket, 'items'> & { items_json: string }>(
    `SELECT * FROM (
       SELECT k.id, k.kot_number, k.order_number, k.table_number, k.items_json, COALESCE(k.section, '') AS section, COALESCE(k.order_type, '') AS order_type,
         datetime(k.printed_at, 'localtime') AS time, COALESCE(NULLIF(u.full_name, ''), u.username, '') AS cashier, s.user_id
       FROM kot_tickets k LEFT JOIN shifts s ON s.id = k.shift_id LEFT JOIN users u ON u.id = s.user_id)
     WHERE (?1 IS NULL OR id = ?1) AND (?2 IS NULL OR user_id = ?2) AND (?3 IS NULL OR time >= ?3) AND (?4 IS NULL OR time < date(?4, '+1 day'))
       AND (?5 = '' OR order_number = ?6 OR table_number = ?6 OR cashier LIKE ?7 ESCAPE '\\')
     ORDER BY id DESC LIMIT ?8`,
    [id ?? null, userId ?? null, from ?? null, to ?? null, words, number, `%${words.replace(/[\\%_]/g, '\\$&')}%`, limit],
  );
  return rows.map(({ items_json, ...row }) => ({ ...row, items: JSON.parse(items_json) as KotItem[] }));
}
