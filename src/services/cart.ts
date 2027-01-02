import type { Database } from '@/db/database';
import type { SqlDriver } from '@/db/types';
import { formatQuantity, round6 } from './numbers';
import type { DiscountType } from './products';
import type { Settings } from './settings';

export interface CartLine {
  /** Only identifies the line on screen. */
  key: number;
  product_id: number;
  product_name: string;
  quantity: number;
  unit_price: number;
  discount_type: DiscountType;
  discount_value: number;
  /** Discount for one unit. */
  discount_amount: number;
  /** null when it is sold by the item */
  unit: string | null;
  tax_class_id: number | null;
  tax_rate: number;
  /** How much of the quantity the kitchen already has. */
  kot_sent_qty: number;
  /** Packed to take home, which costs PARCEL_FEE for each one. */
  is_parcel: boolean;
  /** An amount typed on the calculator, without a product of its own. */
  custom?: boolean;
  /** Never goes on a kitchen ticket. */
  no_kot?: boolean;
}

/** A product as the billing screen needs it. */
export interface Sellable {
  id: number;
  name: string;
  price: number;
  wholesale_price: number;
  stock: number;
  is_unlimited: number;
  unit: string | null;
  image_path: string | null;
  has_variants: number;
  discount_type: DiscountType;
  discount_value: number;
  tax_class_id: number | null;
  tax_rate: number;
  /** 0: the kitchen has nothing to do with it. */
  kot_enabled: number;
}

const SELLABLE = `
  SELECT p.id, p.name, p.price, COALESCE(p.wholesale_price, 0) AS wholesale_price, COALESCE(p.stock_quantity, 0) AS stock,
    p.is_unlimited, CASE WHEN p.product_type = 'unit' THEN COALESCE(p.unit, '') END AS unit, p.image_path,
    COALESCE(p.has_variants, 0) AS has_variants, COALESCE(p.discount_type, 'none') AS discount_type,
    COALESCE(p.discount_value, 0) AS discount_value, t.id AS tax_class_id, COALESCE(t.rate, 0) AS tax_rate,
    COALESCE(p.kot_enabled, 1) AS kot_enabled
  FROM products p LEFT JOIN tax_classes t ON t.deleted = 0
    AND t.id = COALESCE(p.tax_class_id, (SELECT id FROM tax_classes WHERE is_default = 1 AND deleted = 0 LIMIT 1))
  WHERE p.is_active = 1 AND p.deleted = 0`;

/** Products of this category come first in billing, as on the desktop. */
export const FAVOURITE = 'FAVOURITE';
const IS_FAVOURITE = `EXISTS (SELECT 1 FROM categories f WHERE f.id = p.category_id AND f.deleted = 0 AND TRIM(f.name) = '${FAVOURITE}' COLLATE NOCASE)`;

export type StockFilter = 'all' | 'low' | 'out';
/** From this quantity down, billing calls it low, as on the desktop. */
const LOW_STOCK = 5;
const STOCK_FILTERS: Record<StockFilter, string> = {
  all: '', low: `AND q.is_unlimited = 0 AND q.stock_quantity > 0 AND q.stock_quantity <= ${LOW_STOCK}`, out: 'AND q.is_unlimited = 0 AND COALESCE(q.stock_quantity, 0) <= 0',
};

/** Products for the billing screen. Variants are shown under their main product, which is low when one of them is. */
export function listSellable(db: Database, options: { search?: string; categoryId?: number | null; stock?: StockFilter; limit?: number } = {}) {
  const stock = STOCK_FILTERS[options.stock ?? 'all'];
  const like = `%${(options.search ?? '').trim().replace(/[\\%_]/g, '\\$&')}%`;
  return db.all<Sellable>(
    `${SELLABLE} AND p.parent_id IS NULL AND (?1 IS NULL OR p.category_id = ?1)
       AND (p.name LIKE ?2 ESCAPE '\\' OR p.barcode LIKE ?2 ESCAPE '\\' OR EXISTS (
         SELECT 1 FROM products x WHERE x.parent_id = p.id AND x.deleted = 0 AND x.is_active = 1
           AND (x.name LIKE ?2 ESCAPE '\\' OR x.barcode LIKE ?2 ESCAPE '\\')))
       ${stock && `AND EXISTS (SELECT 1 FROM products q WHERE q.deleted = 0 AND q.is_active = 1 AND COALESCE(q.has_variants, 0) = 0 AND (q.id = p.id OR q.parent_id = p.id) ${stock})`}
     ORDER BY ${IS_FAVOURITE} DESC, p.name COLLATE NOCASE, p.id LIMIT ?3`,
    [options.categoryId ?? null, like, options.limit ?? 60],
  );
}

export const listSellableVariants = (db: Database, parentId: number) =>
  db.all<Sellable>(`${SELLABLE} AND p.parent_id = ? ORDER BY p.id`, [parentId]);

/** What sold most in the last 30 days, as on the desktop. A variant shows up as itself. */
export const listPopular = (db: Database, limit = 8) =>
  db.all<Sellable>(
    `${SELLABLE} AND COALESCE(p.has_variants, 0) = 0 AND p.id IN (
       SELECT i.product_id FROM sale_items i JOIN sales s ON s.id = i.sale_id
       WHERE s.deleted = 0 AND i.deleted = 0 AND s.sale_date >= datetime('now', 'localtime', '-30 days')
       GROUP BY i.product_id ORDER BY SUM(i.quantity) DESC LIMIT ?) ORDER BY p.name COLLATE NOCASE`, [limit],
  );

/** Prices and stock to look at, without selling. Every variant has its own row. */
export function checkPrices(db: Database, search: string, limit = 30) {
  const like = `%${search.trim().replace(/[\\%_]/g, '\\$&')}%`;
  return db.all<Sellable>(
    `${SELLABLE} AND COALESCE(p.has_variants, 0) = 0 AND (p.name LIKE ?1 ESCAPE '\\' OR p.barcode LIKE ?1 ESCAPE '\\')
     ORDER BY p.name COLLATE NOCASE, p.id LIMIT ?2`, [like, limit],
  );
}

export const getSellable = (db: Database, id: number) => db.get<Sellable>(`${SELLABLE} AND p.id = ?`, [id]);

export const findByBarcode = (db: Database, barcode: string) =>
  db.get<Sellable>(`${SELLABLE} AND p.barcode = ?`, [barcode.trim()]);

/** Stock on hand by selling price, in the order it is sold. A new delivery can have a new price. */
export interface PriceTier { quantity: number; price: number }
export const getPriceTiers = (db: Pick<SqlDriver, 'all'>, productId: number) =>
  db.all<PriceTier>(
    `SELECT b.quantity_remaining AS quantity, CASE WHEN b.unit_price > 0 THEN b.unit_price ELSE p.price END AS price
     FROM stock_batches b JOIN products p ON p.id = b.product_id
     WHERE b.product_id = ? AND b.quantity_remaining > 0 AND b.deleted = 0
     ORDER BY COALESCE(NULLIF(b.expire_date, ''), '9999-12-31'), b.received_at, b.id`,
    [productId],
  );

/** What is left at each price, without what the cart already has. */
export function pricesLeft(lines: CartLine[], productId: number, tiers: PriceTier[]): PriceTier[] {
  const left = new Map<number, number>();
  for (const t of tiers) left.set(t.price, (left.get(t.price) ?? 0) + t.quantity);
  return [...left].map(([price, quantity]) => ({
    price, quantity: Math.max(round6(quantity - lines.filter((l) => l.product_id === productId && l.unit_price === price)
      .reduce((sum, l) => sum + l.quantity, 0)), 0),
  }));
}

const round = (value: number, decimals: number) => Number(`${Math.round(Number(`${value.toFixed(8)}e${decimals}`))}e-${decimals}`);

/** The desktop's price for packing one item to take home. */
export const PARCEL_FEE = 20;
/** What one costs on the bill, before its discount. */
export const billedPrice = (line: Pick<CartLine, 'unit_price' | 'is_parcel'>) => round(line.unit_price + (line.is_parcel ? PARCEL_FEE : 0), 4);

export const lineSubtotal = (line: CartLine) => round(line.quantity * (billedPrice(line) - line.discount_amount), 4);
export const lineTax = (line: CartLine) => round(lineSubtotal(line) * (line.tax_rate / 100), 2);

export function unitDiscount(price: number, type: DiscountType, value: number): number {
  if (type === 'percentage') return round((price * Math.min(value, 100)) / 100, 2);
  return type === 'fixed' ? Math.min(round(value, 2), price) : 0;
}

let nextKey = 1;
export const newLineKey = () => nextKey++;

/**
 * Adds a quantity and returns the new lines. When the stock on hand has more than one selling
 * price, `price` is the one the cashier chose. Without it, the quantity is split into one line per price.
 * `like` adds more of a line that is already in the cart, keeping its price, discount and packing.
 */
export function addToCart(
  lines: CartLine[], product: Sellable, quantity: number, tiers: PriceTier[], options: { wholesale?: boolean; like?: CartLine; price?: number } = {},
): CartLine[] {
  if (!(quantity > 0)) throw new Error('Enter a quantity greater than 0.');
  if (product.has_variants) throw new Error('Choose a variant.');
  if (product.unit === null && !Number.isInteger(quantity)) throw new Error('This product is sold in whole numbers.');
  const inCart = lines.filter((l) => l.product_id === product.id);
  const total = round6(inCart.reduce((sum, l) => sum + l.quantity, 0) + quantity);
  if (!product.is_unlimited && total > round6(product.stock)) {
    throw new Error(product.stock > 0
      ? `Only ${formatQuantity(product.stock)} ${product.unit ?? ''} of ${product.name} in stock.`.replace('  ', ' ')
      : `${product.name} is out of stock.`);
  }

  const { like } = options;
  const parts: PriceTier[] = [];
  const left = pricesLeft(lines, product.id, tiers);
  // Weighed products are still split, because one weight can use up the last of an old price
  const chosen = product.unit === null && left.length > 1 && !product.is_unlimited ? like?.unit_price ?? options.price : undefined;
  const atChosen = left.find((t) => t.price === chosen);
  if (atChosen) {
    if (quantity > atChosen.quantity) throw new Error(`Only ${formatQuantity(atChosen.quantity)} more of ${product.name} at the price ${atChosen.price}.`);
    parts.push({ quantity, price: atChosen.price });
  } else if (like && !tiers.some((t) => t.price === like.unit_price)) parts.push({ quantity, price: like.unit_price });
  else if (options.wholesale && product.wholesale_price > 0) parts.push({ quantity, price: product.wholesale_price });
  else if (product.is_unlimited || !tiers.length) parts.push({ quantity, price: product.price });
  else {
    let rest = quantity;
    for (const tier of left) {
      const take = Math.min(rest, tier.quantity);
      if (take > 0) parts.push({ quantity: take, price: tier.price });
      rest = round6(rest - take);
    }
    if (rest > 0) parts.push({ quantity: rest, price: tiers[tiers.length - 1].price });
  }

  const { discount_type, discount_value } = like ?? product;
  const isParcel = like?.is_parcel ?? false;
  const result = [...lines];
  for (const part of parts) {
    const at = result.findLastIndex((l) => l.product_id === product.id && l.unit_price === part.price
      && l.discount_type === discount_type && l.discount_value === discount_value && l.is_parcel === isParcel);
    if (at >= 0) result[at] = { ...result[at], quantity: round6(result[at].quantity + part.quantity) };
    else {
      result.push({
        key: newLineKey(), product_id: product.id, product_name: product.name, quantity: part.quantity, unit_price: part.price,
        discount_type, discount_value, discount_amount: unitDiscount(part.price, discount_type, discount_value),
        unit: product.unit, tax_class_id: product.tax_class_id, tax_rate: product.tax_rate, kot_sent_qty: 0, is_parcel: isParcel,
        ...(product.kot_enabled ? {} : { no_kot: true }),
      });
    }
  }
  return result;
}

/** Lowers a line's quantity, or removes the line at 0. Use addToCart to raise it. */
export const lowerQuantity = (lines: CartLine[], key: number, quantity: number): CartLine[] =>
  lines.flatMap((l) => {
    if (l.key !== key) return [l];
    return quantity > 0 ? [{ ...l, quantity, kot_sent_qty: Math.min(l.kot_sent_qty, quantity) }] : [];
  });

export function setLineDiscount(lines: CartLine[], key: number, type: DiscountType, value: number): CartLine[] {
  return lines.map((l) => {
    if (l.key !== key) return l;
    if (type === 'percentage' && value > 100) throw new Error('The discount cannot be more than 100%.');
    if (type === 'fixed' && value > l.unit_price) throw new Error('The discount cannot be more than the price.');
    const off = type === 'none' || !value;
    return {
      ...l, discount_type: off ? 'none' : type, discount_value: off ? 0 : value,
      discount_amount: off ? 0 : unitDiscount(l.unit_price, type, value),
    };
  });
}

/** `retail` is a counter sale in a restaurant: nothing goes to the kitchen and there is no charge. */
export type OrderType = 'dine_in' | 'takeaway' | 'delivery' | 'retail';
export interface Amount { type: 'pct' | 'flat'; value: number }
export interface Charge extends Amount { kind: 'service' | 'delivery' | 'takeaway' }

export const CHARGE_LABELS = { service: 'Service charge', delivery: 'Delivery charge', takeaway: 'Takeaway charge' };

/** What someone changed about the charge of one bill. */
export interface ChargeChoice { waiveCharge?: boolean; /** Used instead of the one in Settings. */ customCharge?: Amount | null }

/** Which charge this kind of order can have. Retail bills have none. */
export const chargeKind = (settings: Settings, orderType: OrderType | null): Charge['kind'] | null =>
  (settings.restaurant_mode !== '1' || !orderType || orderType === 'retail' ? null : orderType === 'dine_in' ? 'service' : orderType);

/** The one charge of a bill: the one chosen for it, or the one in Settings if the restaurant uses it. */
export function chargeFor(settings: Settings, orderType: OrderType | null, choice: ChargeChoice = {}): Charge | null {
  const kind = chargeKind(settings, orderType);
  if (!kind || choice.waiveCharge) return null;
  if (choice.customCharge) return choice.customCharge.value > 0 ? { ...choice.customCharge, kind } : null;
  const value = Number(settings[`${kind}_charge_value`]) || 0;
  if (settings[`${kind}_charge_enabled`] !== '1' || value <= 0) return null;
  return { kind, type: settings[`${kind}_charge_type`] === 'pct' ? 'pct' : 'flat', value };
}

/** Amounts the cashier types for the whole bill. They are not products, and are part of the total. */
export interface Extras { table: number; counter: number }
export const NO_EXTRAS: Extras = { table: 0, counter: 0 };
/** In the order they are printed. */
export const EXTRA_LABELS = { counter: 'Counter Bill', table: 'Table Bill' };

export interface Totals {
  subtotal: number;
  tax: number;
  billDiscount: number;
  promo: number;
  /** Money taken off for loyalty points. */
  points: number;
  charge: number;
  /** Table Bill and Counter Bill. */
  extras: number;
  /** Every discount together. */
  discount: number;
  total: number;
}

/** Discounts and charges are worked out on the subtotal with tax, as on the desktop. */
export function getTotals(
  lines: CartLine[], settings: Pick<Settings, 'currency_decimals'>, billDiscount?: Amount | null, charge?: Amount | null,
  extra: { promo?: Amount | null; points?: number; extras?: Extras } = {},
): Totals {
  const subtotal = round(lines.reduce((sum, l) => sum + lineSubtotal(l), 0), 4);
  const tax = round(lines.reduce((sum, l) => sum + lineTax(l), 0), 2);
  const base = subtotal + tax;
  const amountOf = (a: Amount | null | undefined) => (a ? round(a.type === 'pct' ? (base * a.value) / 100 : a.value, 4) : 0);
  // Together the discounts never go below zero
  let left = round(base, 4);
  const take = (amount: number) => { const part = Math.min(amount, left); left = round(left - part, 4); return part; };
  const manual = take(amountOf(billDiscount));
  const promo = take(amountOf(extra.promo));
  const points = take(extra.points ?? 0);
  const off = round(manual + promo + points, 4);
  const added = lines.length ? amountOf(charge) : 0;
  const extras = lines.length && extra.extras ? round(extra.extras.table + extra.extras.counter, 2) : 0;
  return {
    subtotal, tax, billDiscount: manual, promo, points, charge: added, extras,
    discount: round(lines.reduce((sum, l) => sum + l.discount_amount * l.quantity, 0) + off, 4),
    // Rounded to what is shown, so the exact amount on screen always pays the bill
    total: round(Math.max(base - off + added + extras, 0), Math.max(Number(settings.currency_decimals) || 0, 2)),
  };
}
