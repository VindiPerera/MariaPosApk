// More from the desktop's branch negombo. None of it is synced.
export const HELD_ORDERS_SCHEMA = `
ALTER TABLE products ADD COLUMN kot_enabled INTEGER DEFAULT 1;
ALTER TABLE kot_tickets ADD COLUMN order_type TEXT DEFAULT '';
ALTER TABLE kot_tickets ADD COLUMN section TEXT DEFAULT '';
ALTER TABLE stock_receipts ADD COLUMN location TEXT DEFAULT 'shop';

CREATE TABLE held_orders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER REFERENCES users (id),
    items INTEGER NOT NULL,
    total REAL NOT NULL,
    order_json TEXT NOT NULL,
    created_at TEXT DEFAULT (datetime('now','localtime'))
);
CREATE TABLE sms_pending (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ref TEXT NOT NULL UNIQUE,
    type TEXT NOT NULL,
    phone TEXT NOT NULL,
    message TEXT NOT NULL,
    created_at TEXT DEFAULT (datetime('now','localtime'))
);
CREATE TABLE sms_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ref TEXT NOT NULL UNIQUE,
    phone TEXT,
    message TEXT,
    status TEXT,
    created_at TEXT DEFAULT (datetime('now','localtime'))
);
`;
