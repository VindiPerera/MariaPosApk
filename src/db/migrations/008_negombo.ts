// From the desktop's branch negombo, with the same names. Store and payroll stay on this phone: they are never synced.
export const NEGOMBO_SCHEMA = `
ALTER TABLE sales ADD COLUMN packing_charge_amount REAL DEFAULT 0;
ALTER TABLE sales ADD COLUMN others_charge_amount REAL DEFAULT 0;
ALTER TABLE sales ADD COLUMN extras_cash_amount REAL DEFAULT 0;
ALTER TABLE users ADD COLUMN hidden_pages TEXT DEFAULT '';
ALTER TABLE users ADD COLUMN sales_view_mode TEXT DEFAULT 'all';
ALTER TABLE users ADD COLUMN sales_view_limit REAL DEFAULT 0;
ALTER TABLE products ADD COLUMN manufactured_date TEXT DEFAULT NULL;
ALTER TABLE products ADD COLUMN store_only INTEGER DEFAULT 0;

CREATE TABLE warehouse_stock (
    product_id INTEGER PRIMARY KEY REFERENCES products (id),
    quantity REAL NOT NULL DEFAULT 0,
    avg_cost REAL NOT NULL DEFAULT 0,
    updated_at TEXT DEFAULT (datetime('now','localtime'))
);
CREATE TABLE warehouse_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    product_id INTEGER NOT NULL REFERENCES products (id),
    quantity_change REAL NOT NULL,
    change_type TEXT NOT NULL,
    unit_cost REAL DEFAULT 0,
    reason TEXT,
    reference TEXT,
    user_id INTEGER,
    created_at TEXT DEFAULT (datetime('now','localtime'))
);
CREATE INDEX idx_warehouse_history_date ON warehouse_history (created_at);
CREATE TABLE stock_transfers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    transfer_number TEXT NOT NULL,
    user_id INTEGER,
    notes TEXT,
    created_at TEXT DEFAULT (datetime('now','localtime'))
);
CREATE TABLE stock_transfer_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    transfer_id INTEGER NOT NULL REFERENCES stock_transfers (id),
    product_id INTEGER NOT NULL REFERENCES products (id),
    quantity REAL NOT NULL,
    unit_cost REAL DEFAULT 0
);
CREATE INDEX idx_stock_transfer_items_transfer ON stock_transfer_items (transfer_id);

CREATE TABLE employees (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    employee_code TEXT NOT NULL UNIQUE,
    full_name TEXT NOT NULL,
    contact_number TEXT DEFAULT '',
    department TEXT DEFAULT '',
    designation TEXT DEFAULT '',
    date_of_joining TEXT DEFAULT '',
    basic_salary REAL NOT NULL DEFAULT 0,
    allowances REAL NOT NULL DEFAULT 0,
    bank_name TEXT DEFAULT '',
    bank_account_number TEXT DEFAULT '',
    bank_account_name TEXT DEFAULT '',
    is_active INTEGER DEFAULT 1,
    notes TEXT DEFAULT '',
    created_at TEXT DEFAULT (datetime('now','localtime'))
);
CREATE TABLE attendance_records (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    employee_id INTEGER NOT NULL REFERENCES employees (id),
    attendance_date TEXT NOT NULL,
    time_in TEXT DEFAULT '',
    time_out TEXT DEFAULT '',
    status TEXT NOT NULL CHECK(status IN ('present','absent','late','half_day')),
    source TEXT NOT NULL DEFAULT 'manual' CHECK(source IN ('import','manual')),
    notes TEXT DEFAULT '',
    ot_hours REAL NOT NULL DEFAULT 0,
    created_at TEXT DEFAULT (datetime('now','localtime')),
    UNIQUE (employee_id, attendance_date)
);
CREATE INDEX idx_attendance_date ON attendance_records (attendance_date);
CREATE TABLE payroll_runs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    period_month TEXT NOT NULL UNIQUE,
    status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','finalized')),
    total_payout REAL NOT NULL DEFAULT 0,
    created_at TEXT DEFAULT (datetime('now','localtime')),
    finalized_at TEXT
);
CREATE TABLE payroll_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    payroll_run_id INTEGER NOT NULL REFERENCES payroll_runs (id),
    employee_id INTEGER NOT NULL REFERENCES employees (id),
    basic_salary REAL NOT NULL DEFAULT 0,
    allowances REAL NOT NULL DEFAULT 0,
    attendance_deduction REAL NOT NULL DEFAULT 0,
    manual_deduction REAL NOT NULL DEFAULT 0,
    manual_override_amount REAL,
    ot_pay REAL NOT NULL DEFAULT 0,
    net_pay REAL NOT NULL DEFAULT 0,
    calculation_notes TEXT DEFAULT '',
    deduction_notes TEXT DEFAULT '',
    UNIQUE (payroll_run_id, employee_id)
);
`;
