// Restaurant tables and columns from the desktop's maria-restaurant branch (commit 9dbc4e2),
// which "main" does not have. Same names and types, so both desktop editions stay compatible.
export const RESTAURANT_SCHEMA = `
CREATE TABLE restaurant_tables (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    table_number INTEGER UNIQUE NOT NULL,
    status TEXT DEFAULT 'free',
    is_active INTEGER DEFAULT 1,
    updated_at TEXT
);

CREATE TABLE table_orders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    table_id INTEGER NOT NULL,
    shift_id INTEGER,
    status TEXT DEFAULT 'open',
    opened_at TEXT,
    updated_at TEXT,
    sale_id INTEGER,
    FOREIGN KEY (table_id) REFERENCES restaurant_tables (id),
    FOREIGN KEY (shift_id) REFERENCES shifts (id),
    FOREIGN KEY (sale_id) REFERENCES sales (id)
);

CREATE TABLE table_order_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    table_order_id INTEGER NOT NULL,
    product_id INTEGER NOT NULL,
    product_name TEXT NOT NULL,
    quantity REAL NOT NULL,
    unit_price REAL NOT NULL,
    discount_type TEXT DEFAULT 'none',
    discount_value REAL DEFAULT 0,
    discount_amount REAL DEFAULT 0,
    subtotal REAL NOT NULL,
    is_unit INTEGER DEFAULT 0,
    unit_label TEXT DEFAULT '',
    kot_sent_qty REAL DEFAULT 0,
    is_parcel INTEGER DEFAULT 0,
    updated_at TEXT,
    FOREIGN KEY (table_order_id) REFERENCES table_orders (id),
    FOREIGN KEY (product_id) REFERENCES products (id)
);

CREATE TABLE kot_tickets (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    table_order_id INTEGER,
    shift_id INTEGER,
    kot_number INTEGER NOT NULL,
    order_number INTEGER,
    table_number INTEGER,
    items_json TEXT,
    printed_at TEXT,
    FOREIGN KEY (table_order_id) REFERENCES table_orders (id),
    FOREIGN KEY (shift_id) REFERENCES shifts (id)
);

CREATE TABLE wastage_records (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    product_id INTEGER NOT NULL,
    quantity REAL NOT NULL,
    reason TEXT NOT NULL,
    notes TEXT DEFAULT '',
    unit_cost REAL DEFAULT 0,
    batch_allocations TEXT DEFAULT '[]',
    user_id INTEGER,
    created_at TEXT NOT NULL,
    deleted INTEGER DEFAULT 0,
    FOREIGN KEY (product_id) REFERENCES products (id)
);

ALTER TABLE shifts ADD COLUMN kot_counter INTEGER DEFAULT 0;
ALTER TABLE sales ADD COLUMN table_id INTEGER REFERENCES restaurant_tables(id);
ALTER TABLE sales ADD COLUMN table_number INTEGER;
ALTER TABLE sales ADD COLUMN service_charge_amount REAL DEFAULT 0;
ALTER TABLE sales ADD COLUMN delivery_charge_amount REAL DEFAULT 0;
ALTER TABLE sales ADD COLUMN takeaway_charge_amount REAL DEFAULT 0;
ALTER TABLE sales ADD COLUMN is_delivery INTEGER DEFAULT 0;
ALTER TABLE sales ADD COLUMN order_number INTEGER;

CREATE INDEX idx_table_orders_table_status ON table_orders(table_id, status);
CREATE INDEX idx_table_order_items_order ON table_order_items(table_order_id);
CREATE INDEX idx_kot_tickets_printed ON kot_tickets(printed_at);
CREATE INDEX idx_wastage_created ON wastage_records(created_at);
`;
