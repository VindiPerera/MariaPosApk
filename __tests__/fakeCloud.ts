type Row = Record<string, unknown>;
const NEWEST = ['suppliers', 'tax_classes', 'products', 'supplier_credit_bills', 'customers', 'customer_credit_bills', 'expense_categories',
  'expense_range_plans', 'expenses', 'bank_accounts', 'bank_entries', 'bank_cheques', 'product_suppliers'];
const ONCE = ['stock_adjustments', 'stock_history', 'supplier_credit_payments', 'customer_credit_payments', 'bank_cheque_events', 'sale_items', 'shift_sessions', 'till_transactions'];

/** Behaves like the cloud panel's SyncController and its "changes" pages. Its clock only moves when told to. */
export class FakeCloud {
  tables: Record<string, Map<string, Row & { synced: string }>> = {};
  sales = new Map<string, Row>();
  /** Like a panel from before phones could download sales. */
  oldPanel = false;
  salesPage = 500;
  texts: string[] = [];
  requests: string[] = [];
  bodies: Row[] = [];
  down = false;
  /** Runs before a page is answered, to act like another device in the middle of a sync. */
  before: (path: string) => void = () => undefined;
  private clock = Date.parse('2030-01-01T00:00:00Z');

  now = () => new Date(this.clock).toISOString().slice(0, 19);
  tick = () => { this.clock += 1000; };
  table = (name: string) => (this.tables[name] ??= new Map());
  rows = (name: string) => [...this.table(name).values()];
  find = (name: string, value: string) => this.rows(name).find((r) => r.name === value)!;

  private move(uuid: unknown, quantity: number, cost?: unknown) {
    const p = this.table('products').get(String(uuid));
    if (p) Object.assign(p, { stock_quantity: Number(p.stock_quantity) + quantity, synced: this.now(), ...(cost === undefined ? {} : { cost }) });
  }

  push(data: Row) {
    if (!('stock_history' in data)) throw new Error('taken for an old version');
    const list = (key: string) => (data[key] ?? []) as Row[];
    for (const s of list('sales')) {
      const key = String(s.invoice_number);
      if (!this.sales.has(key) && s.customer_phone && s.payment_method !== 'cash_return') this.texts.push(key);
      this.sales.set(key, { ...s, synced: this.now() });
    }
    for (const key of NEWEST) {
      for (const r of list(key)) {
        const old = this.table(key).get(String(r.uuid));
        if (old && String(r.updated_at) <= String(old.updated_at)) continue;
        this.table(key).set(String(r.uuid), { ...r, ...(old && key === 'products' ? { stock_quantity: old.stock_quantity } : {}), synced: this.now() });
      }
    }
    for (const key of ONCE) {
      for (const r of list(key)) {
        if (this.table(key).has(String(r.uuid))) continue;
        this.table(key).set(String(r.uuid), { ...r, synced: this.now() });
        if (key === 'stock_adjustments' || key === 'stock_history') this.move(r.product_uuid, Number(r.quantity_change));
      }
    }
    for (const g of list('grr_sessions')) {
      if (this.table('grr_sessions').has(String(g.batch_id))) continue;
      this.table('grr_sessions').set(String(g.batch_id), { ...g, synced: this.now() });
      for (const l of g.lines as Row[]) this.move(l.product_uuid, Number(l.quantity), l.unit_cost);
    }
  }

  fetch = async (url: string, init: RequestInit = {}): Promise<Response> => {
    if (this.down) throw new Error('offline');
    const { pathname, searchParams } = new URL(url);
    const path = pathname.replace('/api/', '');
    this.requests.push(path);
    this.before(path);
    let body: Row = { status: 'ok' };
    if (path === 'license/validate') body = { status: 'ok', token: 'tok', license_expires_at: null, is_suspended: false };
    else if (path === 'license/status') body = { status: 'ok', license_expires_at: null, is_suspended: false, sms_enabled: true, sms_credits_remaining: 7 };
    else if (path === 'sync') {
      const data = JSON.parse(String(init.body)) as Row;
      this.bodies.push(data);
      this.push(data);
    } else if (path === 'sales/changes') {
      if (this.oldPanel) return { status: 404, ok: false, json: async () => ({}) } as Response;
      const [since, after] = [searchParams.get('since')!, Number(searchParams.get('after'))];
      const found = [...this.sales.values()].map((s, n) => ({ ...s, id: n + 1 }) as Row).filter((s) => String(s.synced) >= since && Number(s.id) > after).slice(0, this.salesPage);
      body = {
        status: 'ok', server_time: this.now(), next: found.length === this.salesPage ? found[found.length - 1].id : null,
        sales: found.map((s) => ({ ...s, items: this.rows('sale_items').filter((i) => i.invoice_number === s.invoice_number) })),
      };
    } else if (path.endsWith('/changes')) {
      const key = path.split('/')[0].replace(/-/g, '_');
      const since = searchParams.get('since')!;
      // Laravel sends decimals as text
      const rows = this.rows(key).filter((r) => r.synced >= since).map((r) => JSON.parse(JSON.stringify(r, (_, v: unknown) => (typeof v === 'number' && !Number.isInteger(v) ? String(v) : v))));
      body = { status: 'ok', server_time: this.now(), [key]: rows };
    }
    return { status: 200, ok: true, json: async () => body } as Response;
  };
}
