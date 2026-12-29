// Copied from the MariaPoS desktop app (branch main, commit 6e5924c), so both apps store data
// the same way. Never edit this file after release: add a new migration in migrations/index.ts.
export const BASE_SCHEMA = `
CREATE TABLE users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT UNIQUE NOT NULL,
    password TEXT NOT NULL,
    email TEXT,
    full_name TEXT,
    role TEXT NOT NULL CHECK(role IN ('admin', 'manager', 'accountant', 'cashier', 'others')),
    is_active INTEGER DEFAULT 1,
    created_at TIMESTAMP DEFAULT (datetime('now','localtime')),
    last_login TIMESTAMP
, uuid TEXT, updated_at TEXT, deleted INTEGER DEFAULT 0);

CREATE TABLE categories (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT UNIQUE NOT NULL,
    description TEXT,
    is_active INTEGER DEFAULT 1,
    created_at TIMESTAMP DEFAULT (datetime('now','localtime'))
, uuid TEXT, updated_at TEXT, deleted INTEGER DEFAULT 0);

CREATE TABLE tax_classes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    rate REAL NOT NULL DEFAULT 0,
    split_mode TEXT DEFAULT 'none',
    is_default INTEGER DEFAULT 0,
    deleted INTEGER DEFAULT 0,
    uuid TEXT,
    updated_at TIMESTAMP DEFAULT (datetime('now','localtime')),
    created_at TIMESTAMP DEFAULT (datetime('now','localtime'))
);

CREATE TABLE products (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    barcode TEXT UNIQUE,
    category_id INTEGER,
    tax_class_id INTEGER,
    hsn_sac_code TEXT,
    price REAL NOT NULL,
    cost REAL DEFAULT 0,
    stock_quantity INTEGER DEFAULT 0,
    min_stock_level INTEGER DEFAULT 10,
    description TEXT,
    discount_type TEXT DEFAULT 'none',
    discount_value REAL DEFAULT 0,
    wholesale_price REAL DEFAULT 0,
    is_unlimited INTEGER DEFAULT 0,
    product_type TEXT DEFAULT 'normal',
    unit TEXT DEFAULT NULL,
    expire_date TEXT DEFAULT NULL,
    is_active INTEGER DEFAULT 1,
    uuid TEXT,
    updated_at TIMESTAMP DEFAULT (datetime('now','localtime')),
    deleted INTEGER DEFAULT 0,
    created_at TIMESTAMP DEFAULT (datetime('now','localtime')), has_variants INTEGER DEFAULT 0, parent_id INTEGER REFERENCES products(id), parent_uuid TEXT, variant_options TEXT, variant_attributes TEXT, variant_label TEXT, image_path TEXT,
    FOREIGN KEY (category_id) REFERENCES categories (id),
    FOREIGN KEY (tax_class_id) REFERENCES tax_classes (id)
);

CREATE TABLE suppliers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    contact_person TEXT,
    phone TEXT,
    email TEXT,
    address TEXT,
    notes TEXT,
    is_active INTEGER DEFAULT 1,
    created_at TEXT DEFAULT (datetime('now','localtime')),
    updated_at TEXT DEFAULT (datetime('now','localtime')),
    uuid TEXT,
    deleted INTEGER DEFAULT 0
);

CREATE TABLE product_suppliers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    product_id INTEGER NOT NULL,
    supplier_id INTEGER NOT NULL,
    is_primary INTEGER DEFAULT 0,
    created_at TEXT DEFAULT (datetime('now','localtime')),
    updated_at TEXT DEFAULT (datetime('now','localtime')),
    uuid TEXT,
    deleted INTEGER DEFAULT 0,
    UNIQUE(product_id, supplier_id),
    FOREIGN KEY (product_id) REFERENCES products (id),
    FOREIGN KEY (supplier_id) REFERENCES suppliers (id)
);

CREATE TABLE sales (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    invoice_number TEXT UNIQUE NOT NULL,
    user_id INTEGER NOT NULL,
    shift_id INTEGER,
    total_amount REAL NOT NULL,
    tax_amount REAL DEFAULT 0,
    discount_amount REAL DEFAULT 0,
    payment_method TEXT DEFAULT 'cash',
    payment_received REAL DEFAULT 0,
    balance REAL DEFAULT 0,
    payment_notes TEXT DEFAULT '',
    customer_name TEXT,
    customer_phone TEXT,
    customer_id INTEGER,
    sale_date TIMESTAMP DEFAULT (datetime('now','localtime')),
    uuid TEXT,
    updated_at TEXT,
    deleted INTEGER DEFAULT 0,
    FOREIGN KEY (user_id) REFERENCES users (id),
    FOREIGN KEY (shift_id) REFERENCES shifts (id)
);

CREATE TABLE sale_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sale_id INTEGER NOT NULL,
    product_id INTEGER NOT NULL,
    product_name TEXT NOT NULL,
    quantity REAL NOT NULL,
    unit_price REAL NOT NULL,
    is_unit INTEGER DEFAULT 0,
    unit_label TEXT DEFAULT '',
    subtotal REAL NOT NULL, unit_cost REAL DEFAULT 0, uuid TEXT, updated_at TEXT, deleted INTEGER DEFAULT 0, tax_class_id INTEGER, tax_rate REAL DEFAULT 0, tax_amount REAL DEFAULT 0,
    FOREIGN KEY (sale_id) REFERENCES sales (id),
    FOREIGN KEY (product_id) REFERENCES products (id)
);

CREATE TABLE stock_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    product_id INTEGER NOT NULL,
    quantity_change INTEGER NOT NULL,
    change_type TEXT NOT NULL,
    reason TEXT,
    user_id INTEGER,
    created_at TIMESTAMP DEFAULT (datetime('now','localtime')), uuid TEXT, updated_at TEXT, deleted INTEGER DEFAULT 0,
    FOREIGN KEY (product_id) REFERENCES products (id),
    FOREIGN KEY (user_id) REFERENCES users (id)
);

CREATE TABLE stock_receipts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    supplier_id INTEGER NOT NULL,
    product_id INTEGER NOT NULL,
    quantity REAL NOT NULL,
    unit_cost REAL NOT NULL,
    total_cost REAL NOT NULL,
    payment_method TEXT DEFAULT 'cash',
    amount_paid REAL DEFAULT 0,
    cheque_passing_date TEXT,
    reference_number TEXT,
    grn_number TEXT,
    notes TEXT,
    user_id INTEGER,
    received_at TEXT DEFAULT (datetime('now','localtime')),
    created_at TEXT DEFAULT (datetime('now','localtime')),
    updated_at TEXT DEFAULT (datetime('now','localtime')),
    uuid TEXT,
    deleted INTEGER DEFAULT 0, unit_price REAL DEFAULT 0, batch_id TEXT,
    FOREIGN KEY (supplier_id) REFERENCES suppliers (id),
    FOREIGN KEY (product_id) REFERENCES products (id),
    FOREIGN KEY (user_id) REFERENCES users (id)
);

CREATE TABLE supplier_payments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    supplier_id INTEGER NOT NULL,
    stock_receipt_id INTEGER,
    amount REAL NOT NULL,
    payment_method TEXT NOT NULL CHECK (payment_method IN ('cash','card','bank_transfer','cheque')),
    cheque_passing_date TEXT,
    status TEXT DEFAULT 'pending' CHECK (status IN ('pending','cleared','cancelled')),
    notes TEXT,
    user_id INTEGER,
    payment_date TEXT DEFAULT (datetime('now','localtime')),
    cleared_at TEXT,
    created_at TEXT DEFAULT (datetime('now','localtime')),
    updated_at TEXT DEFAULT (datetime('now','localtime')),
    uuid TEXT,
    deleted INTEGER DEFAULT 0, shift_id INTEGER REFERENCES shifts(id),
    FOREIGN KEY (supplier_id) REFERENCES suppliers (id),
    FOREIGN KEY (stock_receipt_id) REFERENCES stock_receipts (id),
    FOREIGN KEY (user_id) REFERENCES users (id)
);

CREATE TABLE supplier_credit_bills (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    batch_id TEXT NOT NULL,
    supplier_id INTEGER NOT NULL,
    total_amount REAL NOT NULL,
    paid_amount REAL DEFAULT 0,
    remaining_amount REAL NOT NULL,
    status TEXT DEFAULT 'pending',
    created_at TEXT DEFAULT (datetime('now','localtime')),
    updated_at TEXT DEFAULT (datetime('now','localtime')),
    uuid TEXT,
    deleted INTEGER DEFAULT 0,
    FOREIGN KEY (supplier_id) REFERENCES suppliers (id)
);

CREATE TABLE supplier_credit_payments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    credit_bill_id INTEGER NOT NULL,
    amount REAL NOT NULL,
    payment_method TEXT DEFAULT 'cash',
    user_id INTEGER NOT NULL,
    notes TEXT,
    payment_date TEXT DEFAULT (datetime('now','localtime')),
    uuid TEXT,
    updated_at TEXT DEFAULT (datetime('now','localtime')),
    shift_id INTEGER, deleted INTEGER DEFAULT 0,
    FOREIGN KEY (credit_bill_id) REFERENCES supplier_credit_bills (id),
    FOREIGN KEY (user_id) REFERENCES users (id),
    FOREIGN KEY (shift_id) REFERENCES shifts (id)
);

CREATE TABLE customers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    phone TEXT,
    created_at TIMESTAMP DEFAULT (datetime('now','localtime'))
, uuid TEXT, updated_at TEXT, deleted INTEGER DEFAULT 0);

CREATE TABLE app_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

CREATE TABLE shifts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    start_time TEXT NOT NULL,
    start_amount REAL NOT NULL,
    end_time TEXT,
    end_amount REAL,
    total_sales REAL DEFAULT 0,
    notes TEXT,
    status TEXT DEFAULT 'open',
    created_at TEXT DEFAULT (datetime('now','localtime')), uuid TEXT, updated_at TEXT, deleted INTEGER DEFAULT 0,
    FOREIGN KEY (user_id) REFERENCES users (id)
);

CREATE TABLE till_transactions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    shift_id INTEGER,
    user_id INTEGER NOT NULL,
    transaction_type TEXT NOT NULL,
    note TEXT,
    amount REAL NOT NULL,
    created_at TEXT DEFAULT (datetime('now','localtime')), uuid TEXT, updated_at TEXT, deleted INTEGER DEFAULT 0,
    FOREIGN KEY (shift_id) REFERENCES shifts (id),
    FOREIGN KEY (user_id) REFERENCES users (id)
);

CREATE TABLE credit_bills (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sale_id INTEGER NOT NULL,
    customer_id INTEGER,
    customer_name TEXT NOT NULL,
    customer_phone TEXT,
    total_amount REAL NOT NULL,
    paid_amount REAL DEFAULT 0,
    remaining_amount REAL NOT NULL,
    status TEXT DEFAULT 'pending',
    created_at TEXT DEFAULT (datetime('now','localtime')),
    updated_at TEXT DEFAULT (datetime('now','localtime')),
    uuid TEXT,
    deleted INTEGER DEFAULT 0,
    FOREIGN KEY (sale_id) REFERENCES sales (id)
);

CREATE TABLE credit_payments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    credit_bill_id INTEGER NOT NULL,
    amount REAL NOT NULL,
    payment_method TEXT DEFAULT 'cash',
    user_id INTEGER NOT NULL,
    notes TEXT,
    payment_date TEXT DEFAULT (datetime('now','localtime')),
    uuid TEXT,
    updated_at TEXT DEFAULT (datetime('now','localtime')), shift_id INTEGER REFERENCES shifts(id),
    FOREIGN KEY (credit_bill_id) REFERENCES credit_bills (id),
    FOREIGN KEY (user_id) REFERENCES users (id)
);

CREATE TABLE sale_payments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sale_id INTEGER NOT NULL,
    payment_method TEXT NOT NULL,
    amount REAL NOT NULL,
    created_at TEXT DEFAULT (datetime('now','localtime')),
    uuid TEXT,
    updated_at TEXT,
    FOREIGN KEY (sale_id) REFERENCES sales (id)
);

CREATE TABLE sales_returns (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    return_number TEXT UNIQUE NOT NULL,
    original_sale_id INTEGER NOT NULL,
    original_invoice_number TEXT NOT NULL,
    user_id INTEGER NOT NULL,
    shift_id INTEGER,
    total_refund_amount REAL NOT NULL,
    return_type TEXT NOT NULL,
    notes TEXT,
    exchange_return_total REAL,
    exchange_replacement_total REAL,
    exchange_balance_due REAL,
    exchange_payment_method TEXT,
    exchange_notes TEXT,
    return_date TIMESTAMP DEFAULT (datetime('now','localtime')),
    uuid TEXT,
    updated_at TIMESTAMP DEFAULT (datetime('now','localtime')),
    deleted INTEGER DEFAULT 0,
    FOREIGN KEY (original_sale_id) REFERENCES sales (id),
    FOREIGN KEY (user_id) REFERENCES users (id),
    FOREIGN KEY (shift_id) REFERENCES shifts (id)
);

CREATE TABLE sales_return_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    return_id INTEGER NOT NULL,
    product_id INTEGER NOT NULL,
    product_name TEXT NOT NULL,
    quantity REAL NOT NULL,
    unit_price REAL NOT NULL,
    subtotal REAL NOT NULL,
    tax_class_id INTEGER,
    tax_rate REAL DEFAULT 0,
    tax_amount REAL DEFAULT 0,
    replacement_product_id INTEGER,
    replacement_product_name TEXT,
    replacement_unit_price REAL,
    replacement_subtotal REAL,
    uuid TEXT,
    updated_at TIMESTAMP DEFAULT (datetime('now','localtime')),
    deleted INTEGER DEFAULT 0, replacement_quantity REAL, unit_cost REAL,
    FOREIGN KEY (return_id) REFERENCES sales_returns (id),
    FOREIGN KEY (product_id) REFERENCES products (id)
);

CREATE TABLE stock_batches (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    product_id INTEGER NOT NULL,
    stock_receipt_id INTEGER,
    quantity_received REAL NOT NULL,
    quantity_remaining REAL NOT NULL,
    unit_cost REAL NOT NULL DEFAULT 0,
    unit_price REAL NOT NULL DEFAULT 0,
    received_at TEXT NOT NULL,
    lot_number TEXT,
    expire_date TEXT,
    created_at TEXT DEFAULT (datetime('now','localtime')),
    updated_at TEXT DEFAULT (datetime('now','localtime')),
    deleted INTEGER DEFAULT 0,
    uuid TEXT,
    FOREIGN KEY (product_id) REFERENCES products (id),
    FOREIGN KEY (stock_receipt_id) REFERENCES stock_receipts (id)
);

CREATE TABLE sale_item_batch_allocations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sale_item_id INTEGER NOT NULL,
    stock_batch_id INTEGER NOT NULL,
    quantity REAL NOT NULL,
    created_at TEXT DEFAULT (datetime('now','localtime')),
    FOREIGN KEY (sale_item_id) REFERENCES sale_items (id),
    FOREIGN KEY (stock_batch_id) REFERENCES stock_batches (id)
);

CREATE TABLE product_cost_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    product_id INTEGER NOT NULL,
    old_cost REAL,
    new_cost REAL,
    changed_at TEXT DEFAULT (datetime('now','localtime')),
    changed_by_user_id INTEGER,
    FOREIGN KEY (product_id) REFERENCES products (id),
    FOREIGN KEY (changed_by_user_id) REFERENCES users (id)
);

CREATE TABLE audit_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER,
    username TEXT,
    action TEXT NOT NULL,
    target_type TEXT,
    target_id TEXT,
    details TEXT,
    ip_address TEXT DEFAULT '',
    created_at TEXT DEFAULT (datetime('now','localtime'))
);

CREATE TABLE expense_categories (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE,
    created_at TEXT DEFAULT (datetime('now','localtime'))
, uuid TEXT, updated_at TEXT, deleted INTEGER DEFAULT 0);

CREATE TABLE expenses (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    category_id INTEGER,
    description TEXT NOT NULL,
    amount REAL NOT NULL,
    expense_date TEXT NOT NULL,
    user_id INTEGER,
    notes TEXT DEFAULT '',
    created_at TEXT DEFAULT (datetime('now','localtime')), plan_uuid TEXT, plan_seq INTEGER, uuid TEXT, updated_at TEXT, deleted INTEGER DEFAULT 0,
    FOREIGN KEY (category_id) REFERENCES expense_categories (id),
    FOREIGN KEY (user_id) REFERENCES users (id)
);

CREATE TABLE expense_range_plans (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    uuid TEXT,
    category_id INTEGER,
    purpose TEXT NOT NULL,
    range_type TEXT NOT NULL CHECK(range_type IN ('weekly','monthly','yearly','custom')),
    amount_per_period REAL NOT NULL,
    start_date TEXT NOT NULL,
    end_date TEXT NOT NULL,
    total_periods INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','completed','cancelled')),
    user_id INTEGER,
    notes TEXT DEFAULT '',
    created_at TEXT DEFAULT (datetime('now','localtime')),
    updated_at TEXT,
    deleted INTEGER DEFAULT 0,
    FOREIGN KEY (category_id) REFERENCES expense_categories (id),
    FOREIGN KEY (user_id) REFERENCES users (id)
);

CREATE TABLE user_permissions (
    user_id INTEGER NOT NULL,
    permission_key TEXT NOT NULL,
    is_granted INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (user_id, permission_key),
    FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
);

CREATE TABLE loyalty_accounts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    customer_id INTEGER NOT NULL UNIQUE,
    points_balance REAL NOT NULL DEFAULT 0,
    total_earned REAL NOT NULL DEFAULT 0,
    total_redeemed REAL NOT NULL DEFAULT 0,
    created_at TEXT DEFAULT (datetime('now','localtime')),
    updated_at TEXT DEFAULT (datetime('now','localtime')),
    FOREIGN KEY (customer_id) REFERENCES customers (id)
);

CREATE TABLE loyalty_transactions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    customer_id INTEGER NOT NULL,
    sale_id INTEGER,
    type TEXT NOT NULL CHECK(type IN ('earn','redeem','adjustment')),
    points REAL NOT NULL,
    note TEXT DEFAULT '',
    created_at TEXT DEFAULT (datetime('now','localtime')),
    FOREIGN KEY (customer_id) REFERENCES customers (id),
    FOREIGN KEY (sale_id) REFERENCES sales (id)
);

CREATE TABLE promo_codes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    code TEXT NOT NULL UNIQUE,
    discount_type TEXT NOT NULL CHECK(discount_type IN ('pct','flat')),
    discount_value REAL NOT NULL,
    usage_limit INTEGER DEFAULT 0,
    usage_count INTEGER DEFAULT 0,
    valid_from TEXT DEFAULT '',
    valid_to TEXT DEFAULT '',
    is_active INTEGER DEFAULT 1,
    created_at TEXT DEFAULT (datetime('now','localtime'))
);

CREATE TABLE bank_accounts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        uuid TEXT UNIQUE,
        account_type TEXT NOT NULL DEFAULT 'bank',
        name TEXT NOT NULL,
        bank_name TEXT DEFAULT '',
        branch TEXT DEFAULT '',
        account_number TEXT DEFAULT '',
        holder_name TEXT DEFAULT '',
        opening_balance REAL DEFAULT 0,
        opening_date TEXT,
        notes TEXT DEFAULT '',
        is_active INTEGER DEFAULT 1,
        is_system INTEGER DEFAULT 0,
        created_at TEXT DEFAULT (datetime('now','localtime')),
        updated_at TEXT,
        deleted INTEGER DEFAULT 0
    );

CREATE TABLE bank_entries (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        uuid TEXT UNIQUE,
        account_id INTEGER NOT NULL,
        entry_date TEXT NOT NULL,
        entry_type TEXT NOT NULL,
        direction TEXT NOT NULL,
        amount REAL NOT NULL,
        reference TEXT DEFAULT '',
        description TEXT DEFAULT '',
        source TEXT DEFAULT 'manual',
        source_ref TEXT DEFAULT '',
        transfer_uuid TEXT,
        user_id INTEGER,
        cashier TEXT,
        created_at TEXT DEFAULT (datetime('now','localtime')),
        updated_at TEXT,
        deleted INTEGER DEFAULT 0,
        FOREIGN KEY (account_id) REFERENCES bank_accounts (id)
    );

CREATE TABLE bank_cheques (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        uuid TEXT UNIQUE,
        direction TEXT NOT NULL,
        source_type TEXT NOT NULL DEFAULT 'manual',
        source_uuid TEXT,
        party TEXT DEFAULT '',
        cheque_no TEXT DEFAULT '',
        bank_name TEXT DEFAULT '',
        cheque_date TEXT,
        amount REAL NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        account_id INTEGER,
        entry_uuid TEXT,
        settled_date TEXT,
        notes TEXT DEFAULT '',
        created_at TEXT DEFAULT (datetime('now','localtime')),
        updated_at TEXT,
        deleted INTEGER DEFAULT 0,
        FOREIGN KEY (account_id) REFERENCES bank_accounts (id)
    );

CREATE TABLE bank_cheque_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        uuid TEXT UNIQUE,
        cheque_uuid TEXT NOT NULL,
        action TEXT NOT NULL,
        status_after TEXT,
        amount REAL DEFAULT 0,
        account_name TEXT DEFAULT '',
        user_name TEXT DEFAULT '',
        note TEXT DEFAULT '',
        event_at TEXT NOT NULL,
        updated_at TEXT,
        deleted INTEGER DEFAULT 0
    );

CREATE TABLE active_license (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    license_key TEXT,
    activation_date TIMESTAMP NOT NULL,
    expiry_date TIMESTAMP NOT NULL,
    is_active INTEGER DEFAULT 1
, username TEXT, api_token TEXT, is_suspended INTEGER DEFAULT 0, last_verified_at TIMESTAMP);

CREATE TABLE trial_period (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    start_date TIMESTAMP NOT NULL,
    end_date TIMESTAMP NOT NULL,
    trial_days INTEGER NOT NULL,
    is_used INTEGER DEFAULT 1
);

CREATE UNIQUE INDEX uq_stock_history_uuid
    ON stock_history(uuid) WHERE uuid IS NOT NULL;

CREATE INDEX idx_products_parent_id ON products(parent_id);

CREATE INDEX idx_bank_entries_account_date ON bank_entries (account_id, entry_date);

CREATE INDEX idx_bank_entries_updated ON bank_entries (updated_at);

CREATE INDEX idx_bank_cheques_status ON bank_cheques (status, cheque_date);

CREATE INDEX idx_bank_cheques_updated ON bank_cheques (updated_at);

CREATE INDEX idx_bank_cheque_events_cheque ON bank_cheque_events (cheque_uuid, event_at);

CREATE INDEX idx_bank_cheque_events_updated ON bank_cheque_events (updated_at);

CREATE INDEX idx_sales_shift ON sales(shift_id);

CREATE INDEX idx_sales_date ON sales(sale_date);

CREATE INDEX idx_sales_customer ON sales(customer_id);

CREATE INDEX idx_sales_user ON sales(user_id);

CREATE INDEX idx_sales_updated ON sales(updated_at);

CREATE INDEX idx_sale_items_sale ON sale_items(sale_id);

CREATE INDEX idx_sale_items_product ON sale_items(product_id);

CREATE INDEX idx_sale_items_updated ON sale_items(updated_at);

CREATE INDEX idx_sale_payments_sale ON sale_payments(sale_id);

CREATE INDEX idx_sale_alloc_item ON sale_item_batch_allocations(sale_item_id);

CREATE INDEX idx_sale_alloc_batch ON sale_item_batch_allocations(stock_batch_id);

CREATE INDEX idx_batches_product ON stock_batches(product_id);

CREATE INDEX idx_batches_fifo ON stock_batches(product_id, received_at, id) WHERE quantity_remaining > 0 AND deleted = 0;

CREATE INDEX idx_stock_history_product ON stock_history(product_id);

CREATE INDEX idx_stock_receipts_product ON stock_receipts(product_id);

CREATE INDEX idx_products_active ON products(is_active, parent_id, name);

CREATE INDEX idx_products_uuid ON products(uuid);

CREATE INDEX idx_products_updated ON products(updated_at);

CREATE INDEX idx_shifts_user_status ON shifts(user_id, status);

CREATE INDEX idx_shifts_start ON shifts(start_time);

CREATE INDEX idx_returns_sale ON sales_returns(original_sale_id);

CREATE INDEX idx_returns_shift ON sales_returns(shift_id);

CREATE INDEX idx_returns_date ON sales_returns(return_date);

CREATE INDEX idx_return_items_return ON sales_return_items(return_id);

CREATE INDEX idx_credit_bills_sale ON credit_bills(sale_id);

CREATE INDEX idx_credit_bills_customer ON credit_bills(customer_id);

CREATE INDEX idx_credit_bills_uuid ON credit_bills(uuid);

CREATE INDEX idx_credit_payments_bill ON credit_payments(credit_bill_id);

CREATE INDEX idx_credit_payments_shift ON credit_payments(shift_id);

CREATE INDEX idx_credit_payments_uuid ON credit_payments(uuid);

CREATE INDEX idx_till_tx_shift ON till_transactions(shift_id);

CREATE INDEX idx_supplier_payments_shift ON supplier_payments(shift_id);

CREATE INDEX idx_supplier_payments_receipt ON supplier_payments(stock_receipt_id);

CREATE INDEX idx_expenses_date ON expenses(expense_date);

CREATE INDEX idx_expenses_uuid ON expenses(uuid);

CREATE INDEX idx_customers_uuid ON customers(uuid);

CREATE INDEX idx_audit_log_created ON audit_log(created_at);

CREATE INDEX idx_products_category ON products(category_id);

CREATE INDEX idx_products_parent_uuid ON products(parent_uuid);

CREATE INDEX idx_stock_receipts_supplier ON stock_receipts(supplier_id);

CREATE INDEX idx_stock_receipts_batch ON stock_receipts(batch_id);

CREATE INDEX idx_stock_receipts_updated ON stock_receipts(updated_at);

CREATE INDEX idx_stock_batches_receipt ON stock_batches(stock_receipt_id);

CREATE INDEX idx_supplier_payments_supplier ON supplier_payments(supplier_id);

CREATE INDEX idx_supplier_credit_bills_supplier ON supplier_credit_bills(supplier_id);

CREATE INDEX idx_supplier_credit_bills_batch ON supplier_credit_bills(batch_id);

CREATE INDEX idx_supplier_credit_bills_uuid ON supplier_credit_bills(uuid);

CREATE INDEX idx_supplier_credit_payments_bill ON supplier_credit_payments(credit_bill_id);

CREATE INDEX idx_supplier_credit_payments_shift ON supplier_credit_payments(shift_id);

CREATE INDEX idx_supplier_credit_payments_uuid ON supplier_credit_payments(uuid);

CREATE INDEX idx_product_suppliers_supplier ON product_suppliers(supplier_id);

CREATE INDEX idx_product_suppliers_uuid ON product_suppliers(uuid);

CREATE INDEX idx_expenses_category ON expenses(category_id);

CREATE INDEX idx_expenses_plan ON expenses(plan_uuid);

CREATE INDEX idx_expense_plans_uuid ON expense_range_plans(uuid);

CREATE INDEX idx_expense_plans_category ON expense_range_plans(category_id);

CREATE INDEX idx_sales_customer_name_phone ON sales(customer_name, customer_phone);

CREATE INDEX idx_customers_name_phone ON customers(name, phone);

CREATE INDEX idx_customers_updated ON customers(updated_at);

CREATE INDEX idx_credit_bills_status ON credit_bills(status);

CREATE INDEX idx_credit_bills_updated ON credit_bills(updated_at);

CREATE INDEX idx_credit_payments_updated ON credit_payments(updated_at);

CREATE INDEX idx_loyalty_tx_sale ON loyalty_transactions(sale_id);

CREATE INDEX idx_loyalty_tx_customer ON loyalty_transactions(customer_id);

CREATE INDEX idx_stock_history_updated ON stock_history(updated_at);

CREATE INDEX idx_stock_history_type ON stock_history(change_type, updated_at);

CREATE INDEX idx_till_tx_updated ON till_transactions(updated_at);

CREATE INDEX idx_returns_updated ON sales_returns(updated_at);

CREATE INDEX idx_return_items_updated ON sales_return_items(updated_at);

CREATE INDEX idx_shifts_updated ON shifts(updated_at);

CREATE INDEX idx_cost_history_product ON product_cost_history(product_id);
`;
