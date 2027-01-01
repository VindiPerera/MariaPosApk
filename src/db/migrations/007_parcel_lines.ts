// The desktop marks packed lines with "(TA)" on the bill, also on a copy.
export const PARCEL_LINES_SCHEMA = `
ALTER TABLE sale_items ADD COLUMN is_parcel INTEGER DEFAULT 0;
`;
