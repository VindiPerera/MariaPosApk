// The desktop adds the same three columns the first time a customer is edited.
export const CUSTOMERS_SCHEMA = `
ALTER TABLE customers ADD COLUMN email TEXT DEFAULT '';
ALTER TABLE customers ADD COLUMN address TEXT DEFAULT '';
ALTER TABLE customers ADD COLUMN notes TEXT DEFAULT '';
`;
