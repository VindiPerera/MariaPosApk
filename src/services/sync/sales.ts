import type { Database } from '@/db/database';
import { CloudFault } from '../license';
import { earlier, type Fetch } from './pull';
import type { Row } from './push';

/** Where the download of other devices' sales is. It can be cut off after any page and goes on from there. */
export const SALES_STATE = 'cloud_sales_state';
interface State { since: string; after: number; /** Server time of the first page: the next `since`. */ time: string }
const START: State = { since: '1970-01-01T00:00:00', after: 0, time: '' };

const text = (value: unknown) => (value === null || value === undefined ? '' : String(value));
const num = (value: unknown) => { const n = Number(value); return Number.isFinite(n) ? n : 0; };

async function readState(db: Database): Promise<State> {
  const row = await db.get<{ value: string }>('SELECT value FROM app_settings WHERE key = ?', [SALES_STATE]);
  try { return { ...START, ...(JSON.parse(row?.value ?? '') as Partial<State>) }; } catch { return START; }
}

/** Downloads the sales of every other device since the last time. Those made on this phone are skipped. */
export async function pullSales(db: Database, get: Fetch): Promise<void> {
  let state = await readState(db);
  for (;;) {
    const data = await get(`sales/changes?since=${encodeURIComponent(earlier(state.since))}&after=${state.after}`);
    if (data.status !== 'ok' || !Array.isArray(data.sales) || typeof data.server_time !== 'string') throw new CloudFault('The cloud sent an unexpected answer.');
    const next = num(data.next);
    if (next && next <= state.after) throw new CloudFault('The cloud sent an unexpected answer.');
    const time = state.time || data.server_time;
    state = next ? { ...state, after: next, time } : { since: time, after: 0, time: '' };
    const rows = data.sales as Row[];
    await db.write(async (tx) => {
      for (const r of rows) {
        const number = text(r.invoice_number);
        if (!number || !text(r.sale_date)) continue;
        await tx.run(
          `INSERT OR REPLACE INTO cloud_sales
             (invoice_number, sale_date, cashier, customer_name, customer_phone, total_amount, payment_method, owed, tax_amount, discount_amount, items)
           SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11
           WHERE NOT EXISTS (SELECT 1 FROM sales WHERE invoice_number = ?1) AND NOT EXISTS (SELECT 1 FROM sales_returns WHERE return_number = ?1)`,
          [number, text(r.sale_date), text(r.cashier), text(r.customer_name), text(r.customer_phone), num(r.total_amount), text(r.payment_method),
            r.payment_method === 'credit' ? num(r.actual_remaining) : 0, num(r.tax_amount), num(r.discount_amount), JSON.stringify(Array.isArray(r.items) ? r.items : [])],
        );
      }
      await tx.run('INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?)', [SALES_STATE, JSON.stringify(state)]);
    });
    if (!next) return;
  }
}
