import type { Database } from '@/db/database';
import { listCategories, saveCategory } from './categories';
import { parseNumber } from './numbers';
import type { Actor } from './permissions';
import { getProduct, saveProduct, type DiscountType, type ProductInput, type VariantInput } from './products';
import { adjustStock, requireInventory } from './stock';
import { listTaxClasses } from './taxClasses';
import { pathLabel, type OptionPath } from './variants';

/** The desktop's CSV columns, so the same file works in both. Only name and price are required. */
export const IMPORT_COLUMNS = [
  'name', 'price', 'cost', 'barcode', 'category', 'stock', 'min_stock', 'wholesale_price', 'description', 'product_type',
  'unit', 'is_unlimited', 'discount_type', 'discount_value', 'tax_class', 'hsn_sac_code', 'expire_date', 'variant_options',
];

type Values = Partial<Omit<ProductInput, 'variants' | 'image_path' | 'category_id'>>;

/** Blank cells are left out, so an update keeps what the product already has. */
export interface ImportRow {
  line: number;
  name: string;
  price: number;
  category: string;
  values: Values;
  path: OptionPath | null;
}

export interface ImportFile { rows: ImportRow[]; errors: string[] }
export interface ImportResult { added: number; updated: number; skipped: number; errors: string[] }

/** Reads CSV text, including quoted cells with commas, quotes and line breaks in them. */
export function parseCsv(text: string): { line: number; cells: string[] }[] {
  const source = text.replace(/^\uFEFF/, '');
  const header = source.split(/\r?\n/, 1)[0];
  const delimiter = [',', ';', '\t'].reduce((best, d) => (header.split(d).length > header.split(best).length ? d : best));
  const rows: { line: number; cells: string[] }[] = [];
  let cells: string[] = [];
  let cell = '';
  let quoted = false;
  let line = 1;
  let start = 1;
  const endRow = () => {
    cells.push(cell.trim());
    if (cells.some(Boolean)) rows.push({ line: start, cells });
    cells = [];
    cell = '';
  };
  for (let i = 0; i < source.length; i++) {
    const c = source[i];
    if (c === '\n') line++;
    if (quoted) {
      if (c !== '"') cell += c;
      else if (source[i + 1] === '"') { cell += '"'; i++; } else quoted = false;
    } else if (c === '"' && !cell.trim()) { quoted = true; cell = ''; }
    else if (c === delimiter) { cells.push(cell.trim()); cell = ''; }
    else if (c === '\n') { endRow(); start = line; }
    else if (c !== '\r') cell += c;
  }
  if (quoted) throw new Error(`A quote (") opened on line ${start} is never closed.`);
  endRow();
  return rows;
}

/** Checks every row without saving anything, so mistakes can be shown first. */
export async function readImportFile(db: Database, text: string): Promise<ImportFile> {
  if (text.includes('\uFFFD')) throw new Error('Some letters in this file cannot be read. In Excel, save it as "CSV UTF-8".');
  const [header, ...lines] = parseCsv(text);
  const columns = (header?.cells ?? []).map((h) => h.toLowerCase().replace(/[ /]/g, '_'));
  if (!columns.includes('name') || !columns.includes('price')) throw new Error('The first row must have the columns "name" and "price".');
  const taxes = new Map((await listTaxClasses(db)).map((t) => [t.name.toLowerCase(), t.id]));

  const rows: ImportRow[] = [];
  const errors: string[] = [];
  for (const { line, cells } of lines) {
    try {
      rows.push(readRow(line, (column) => cells[columns.indexOf(column)] ?? '', taxes));
    } catch (e) {
      errors.push(`Line ${line}: ${(e as Error).message}`);
    }
  }
  return { rows, errors };
}

function readRow(line: number, cell: (column: string) => string, taxes: Map<string, number>): ImportRow {
  const name = cell('name');
  if (!name) throw new Error('Enter the product name.');
  const price = parseNumber(cell('price'), 'Price');
  if (price <= 0) throw new Error('Enter a price greater than 0.');
  const values: Values = { price };
  const number = (column: string, key: 'cost' | 'stock' | 'min_stock_level' | 'wholesale_price' | 'discount_value', label: string) => {
    if (cell(column)) values[key] = parseNumber(cell(column), label);
  };
  number('cost', 'cost', 'Cost');
  number('stock', 'stock', 'Stock');
  number('min_stock', 'min_stock_level', 'Minimum stock');
  number('wholesale_price', 'wholesale_price', 'Wholesale price');
  number('discount_value', 'discount_value', 'Discount');

  const barcode = cell('barcode');
  if (barcode && !/^\d{1,13}$/.test(barcode)) throw new Error('A barcode can have up to 13 digits and no letters.');
  if (barcode) values.barcode = barcode;
  if (cell('description')) values.description = cell('description');
  if (cell('hsn_sac_code')) values.hsn_sac_code = cell('hsn_sac_code');
  if (cell('expire_date')) values.expire_date = cell('expire_date');
  if (cell('is_unlimited')) values.is_unlimited = ['1', 'yes', 'true'].includes(cell('is_unlimited').toLowerCase());

  const type = cell('product_type').toLowerCase();
  if (type === 'normal') values.unit = null;
  else if (cell('unit')) values.unit = cell('unit');
  else if (type === 'unit') throw new Error('Enter the unit, such as KG.');

  const discount = cell('discount_type').toLowerCase();
  if (discount) {
    if (!['none', 'fixed', 'percentage'].includes(discount)) throw new Error('Discount type must be none, fixed or percentage.');
    values.discount_type = discount as DiscountType;
  }
  const tax = cell('tax_class');
  if (tax) {
    values.tax_class_id = taxes.get(tax.toLowerCase());
    if (!values.tax_class_id) throw new Error(`There is no tax called "${tax}". Add it under Taxes first.`);
  }
  return { line, name, price, category: cell('category'), values, path: readPath(cell('variant_options')) };
}

/** "Size=M; Color=Black" */
function readPath(text: string): OptionPath | null {
  const parts = text.split(/[;|]/).map((p) => p.trim()).filter(Boolean);
  if (!parts.length) return null;
  const path = parts.map((part): [string, string] => {
    const at = part.indexOf('=');
    const name = part.slice(0, Math.max(at, 0)).trim();
    const value = part.slice(at + 1).trim();
    if (!name || !value) throw new Error('Variant options must look like "Size=M; Color=Black".');
    return [name, value];
  });
  if (new Set(path.map(([name]) => name)).size !== path.length) throw new Error('A variant option is listed twice.');
  return path;
}

/** Saves the rows one product at a time, so one bad row does not stop the others. */
export async function importProducts(
  db: Database, actor: Actor, rows: ImportRow[],
  options: { existing: 'skip' | 'update'; minStock: number; variantsEnabled: boolean },
): Promise<ImportResult> {
  requireInventory(actor);
  const result: ImportResult = { added: 0, updated: 0, skipped: 0, errors: [] };
  const categories = new Map((await listCategories(db)).map((c) => [c.name.toLowerCase(), c.id]));
  const blank: ProductInput = {
    name: '', barcode: '', category_id: null, tax_class_id: null, hsn_sac_code: '', price: 0, cost: 0, wholesale_price: 0,
    stock: 0, min_stock_level: options.minStock, description: '', discount_type: 'none', discount_value: 0,
    is_unlimited: false, unit: null, expire_date: '', image_path: null, variants: null,
  };

  const categoryOf = async (row: ImportRow): Promise<Pick<ProductInput, 'category_id'> | object> => {
    if (!row.category) return {};
    const key = row.category.toLowerCase();
    if (!categories.has(key)) {
      await saveCategory(db, actor, row.category);
      for (const c of await listCategories(db)) categories.set(c.name.toLowerCase(), c.id);
    }
    return { category_id: categories.get(key) ?? null };
  };

  const importPlain = async (row: ImportRow) => {
    // Without a barcode the name decides, so importing the same file twice does not add everything again
    const found = await db.get<{ id: number }>(
      row.values.barcode
        ? 'SELECT id FROM products WHERE barcode = ? AND is_active = 1 AND deleted = 0'
        : `SELECT id FROM products WHERE name = ? COLLATE NOCASE AND is_active = 1 AND deleted = 0
             AND COALESCE(has_variants, 0) = 0 AND parent_id IS NULL ORDER BY id LIMIT 1`,
      [row.values.barcode ?? row.name],
    );
    if (found && options.existing === 'skip') { result.skipped++; return; }
    const old = found ? await getProduct(db, found.id) : null;
    const input = { ...(old ?? blank), ...row.values, name: row.name, ...(await categoryOf(row)) };
    const id = await saveProduct(db, actor, input, found?.id);
    if (!old) { result.added++; return; }
    const change = input.is_unlimited ? 0 : input.stock - old.stock;
    if (Math.abs(change) > 1e-6) {
      await adjustStock(db, actor, id, change > 0 ? 'manual_addition' : 'manual_removal', Math.abs(change), 'CSV import');
    }
    result.updated++;
  };

  const importVariants = async (group: ImportRow[]) => {
    if (!options.variantsEnabled) throw new Error('Turn on product variants in Settings first.');
    const [first] = group;
    const found = await db.get<{ id: number }>(
      'SELECT id FROM products WHERE name = ? COLLATE NOCASE AND has_variants = 1 AND is_active = 1 AND deleted = 0 LIMIT 1',
      [first.name],
    );
    const old = found ? await getProduct(db, found.id) : null;
    const variants: VariantInput[] = [...(old?.variants ?? [])];
    const count = { added: 0, updated: 0, skipped: 0 };
    for (const { path, values } of group) {
      const at = variants.findIndex((v) => pathLabel(v.path) === pathLabel(path!));
      if (at >= 0 && options.existing === 'skip') { count.skipped++; continue; }
      const base = at >= 0 ? variants[at] : { ...blank, path: path!, is_active: true };
      const variant: VariantInput = {
        id: base.id, path: base.path, is_active: true, barcode: values.barcode ?? base.barcode, price: values.price ?? base.price,
        cost: values.cost ?? base.cost, wholesale_price: values.wholesale_price ?? base.wholesale_price,
        min_stock_level: values.min_stock_level ?? base.min_stock_level, stock: values.stock ?? base.stock,
      };
      if (at >= 0) { variants[at] = variant; count.updated++; } else { variants.push(variant); count.added++; }
    }
    if (count.added || count.updated) {
      const shared = old && options.existing === 'skip' ? {} : { ...first.values, ...(await categoryOf(first)) };
      await saveProduct(db, actor, { ...(old ?? blank), ...shared, barcode: '', name: old?.name ?? first.name, variants }, found?.id);
    }
    result.added += count.added;
    result.updated += count.updated;
    result.skipped += count.skipped;
  };

  const groups = new Map<string, ImportRow[]>();
  for (const row of rows) {
    const key = row.path ? `variants:${row.name.toLowerCase()}` : `line:${row.line}`;
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  for (const group of groups.values()) {
    try {
      await (group[0].path ? importVariants(group) : importPlain(group[0]));
    } catch (e) {
      result.errors.push(`Line ${group[0].line} (${group[0].name}): ${(e as Error).message}`);
    }
  }
  return result;
}
