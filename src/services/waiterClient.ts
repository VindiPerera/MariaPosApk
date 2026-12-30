import type { Database } from '@/db/database';
import { WAITER_PORT } from './waiterServer';

export interface WaiterLink { host: string; port: number; pin: string }
export interface MenuItem { id: string; name: string; category: string; price: number; unit: string; inStock: boolean }
export interface Menu { categories: { id: string; label: string }[]; items: MenuItem[] }
export interface WaiterTable { id: string; number: number; status: string; activeItemCount: number; activeTotal: number }
export interface TableItem { name: string; quantity: number; subtotal: number; unitLabel: string }
export interface OrderItem { productId: string; quantity: number; note: string }

export type Send = (link: WaiterLink, method: string, path: string, body: string) => Promise<{ status: number; body: string }>;

/** "192.168.1.20" or "192.168.1.20:8765". Only addresses inside a shop's own network. */
export function parseLink(address: string, pin: string): WaiterLink {
  const match = /^(?:http:\/\/)?(\d{1,3}(?:\.\d{1,3}){3})(?::(\d{2,5}))?\/?$/.exec(address.trim());
  const [a, b] = (match?.[1] ?? '').split('.').map(Number);
  const local = a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31);
  if (!match || !local || match[1].split('.').some((n) => Number(n) > 255)) throw new Error('Enter the address shown on the main POS, such as 192.168.1.20.');
  if (!pin.trim() || /\s/.test(pin.trim())) throw new Error('Enter the waiter PIN shown on the main POS.');
  return { host: match[1], port: Number(match[2] ?? WAITER_PORT), pin: pin.trim() };
}

const LINK_KEY = 'waiter_link';

/** Set on a phone that is only used by a waiter. */
export async function loadWaiterLink(db: Database): Promise<WaiterLink | null> {
  const row = await db.get<{ value: string }>('SELECT value FROM app_settings WHERE key = ?', [LINK_KEY]);
  try { return row ? (JSON.parse(row.value) as WaiterLink) : null; } catch { return null; }
}

export const saveWaiterLink = async (db: Database, link: WaiterLink | null): Promise<void> => {
  if (link) await db.run('INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?)', [LINK_KEY, JSON.stringify(link)]);
  else await db.run('DELETE FROM app_settings WHERE key = ?', [LINK_KEY]);
};

export function createWaiterClient(send: Send, link: WaiterLink) {
  const call = async <T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> => {
    const answer = await send(link, method, path, body === undefined ? '' : JSON.stringify(body));
    let data: (T & { error?: string }) | null = null;
    try { data = JSON.parse(answer.body) as T & { error?: string }; } catch { /* handled below */ }
    if (answer.status !== 200 || !data) throw new Error(data?.error || 'The main POS sent an unexpected answer.');
    return data;
  };
  return {
    getMenu: () => call<Menu>('GET', '/api/menu'),
    getTables: async () => (await call<{ tables: WaiterTable[] }>('GET', '/api/tables')).tables,
    getTable: (id: string) => call<{ number: number; items: TableItem[] }>('GET', `/api/tables/${id}`),
    /** Sending again with the same `requestId` never orders twice. */
    order: async (tableId: string, requestId: string, items: OrderItem[]) =>
      (await call<{ order: { orderNumber: number } }>('POST', `/api/tables/${tableId}/order`, { items, requestId })).order.orderNumber,
  };
}
export type WaiterClient = ReturnType<typeof createWaiterClient>;
