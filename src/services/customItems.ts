import { randomUUID } from 'expo-crypto';
import type { Database } from '@/db/database';
import { newLineKey, type CartLine } from './cart';
import { round6 } from './numbers';
import { utcNow } from './time';

/** The hidden product that bill lines without a product of their own point to. Same as the desktop. */
export const CUSTOM_BARCODE = '__OTHER_ITEM__';

export async function customProductId(db: Database): Promise<number> {
  const find = 'SELECT id FROM products WHERE barcode = ?';
  const found = await db.get<{ id: number }>(find, [CUSTOM_BARCODE]);
  if (found) return found.id;
  return db.write(async (tx) => (await tx.get<{ id: number }>(find, [CUSTOM_BARCODE]))?.id ?? (await tx.run(
    `INSERT INTO products (name, barcode, price, cost, stock_quantity, min_stock_level, is_unlimited, is_active, product_type, uuid, updated_at)
     VALUES ('Other Item', ?, 0, 0, 0, 0, 1, 0, 'normal', ?, ?)`, [CUSTOM_BARCODE, randomUUID(), utcNow()],
  )).lastInsertRowId);
}

/** "Item 1", "Item 2", … starting again with every bill. */
export const nextCustomName = (lines: Pick<CartLine, 'product_name'>[]) =>
  `Item ${Math.max(0, ...lines.map((l) => Number(/^item (\d+)$/i.exec(l.product_name.trim())?.[1] ?? 0))) + 1}`;

/** Adds an amount without a product. It has no stock and no tax. */
export function addCustomItem(lines: CartLine[], productId: number, name: string, amount: number): CartLine[] {
  const price = Math.round((amount + Number.EPSILON) * 100) / 100;
  if (!(price > 0)) throw new Error('Enter an amount above 0.');
  const product_name = name.trim() || nextCustomName(lines);
  const at = lines.findLastIndex((l) => l.custom && l.product_name === product_name && l.unit_price === price && !l.discount_amount);
  if (at >= 0) return lines.map((l, i) => (i === at ? { ...l, quantity: round6(l.quantity + 1) } : l));
  return [...lines, {
    key: newLineKey(), product_id: productId, product_name, quantity: 1, unit_price: price, discount_type: 'none', discount_value: 0,
    discount_amount: 0, unit: null, tax_class_id: null, tax_rate: 0, kot_sent_qty: 0, is_parcel: false, custom: true,
  }];
}
