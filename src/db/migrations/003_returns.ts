// Mobile-only columns. The desktop counts every return as cash from the drawer. These keep the part
// that really left the drawer apart, and tie each returned item to the exact bill line.
export const RETURNS_SCHEMA = `
ALTER TABLE sales_returns ADD COLUMN refund_method TEXT;
ALTER TABLE sales_returns ADD COLUMN cash_refund_amount REAL;
ALTER TABLE sales_returns ADD COLUMN credit_refund_amount REAL DEFAULT 0;
ALTER TABLE sales_return_items ADD COLUMN sale_item_id INTEGER REFERENCES sale_items(id);
CREATE INDEX idx_sales_returns_sale ON sales_returns(original_sale_id);
CREATE INDEX idx_sales_returns_shift ON sales_returns(shift_id);
CREATE INDEX idx_sales_return_items_line ON sales_return_items(sale_item_id);
`;
