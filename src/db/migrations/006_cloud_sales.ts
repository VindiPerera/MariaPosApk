/**
 * Sales of other devices, only to look at. They are kept away from `sales`, so reports, shifts, stock and bill
 * numbers of this phone never count them. A refund is a row below zero.
 */
export const CLOUD_SALES_SCHEMA = `
CREATE TABLE cloud_sales (
    invoice_number TEXT PRIMARY KEY,
    sale_date TEXT NOT NULL,
    cashier TEXT NOT NULL DEFAULT '',
    customer_name TEXT NOT NULL DEFAULT '',
    customer_phone TEXT NOT NULL DEFAULT '',
    total_amount REAL NOT NULL DEFAULT 0,
    payment_method TEXT NOT NULL DEFAULT '',
    owed REAL NOT NULL DEFAULT 0,
    tax_amount REAL NOT NULL DEFAULT 0,
    discount_amount REAL NOT NULL DEFAULT 0,
    items TEXT NOT NULL DEFAULT '[]'
);
CREATE INDEX idx_cloud_sales_date ON cloud_sales (sale_date);
`;
