import { randomUUID } from 'expo-crypto';
import type { Database } from '@/db/database';
import type { SqlDriver } from '@/db/types';
import { logAction } from './audit';
import { formatQuantity, round6 } from './numbers';
import { can, type Actor } from './permissions';
import { localNow, utcNow } from './time';

/** Sorts before every real delivery, so opening stock is sold first. */
export const OPENING_STOCK_TIME = '1970-01-01 00:00:00';

/** [stock batch id, quantity taken from it] */
export type Allocation = [batchId: number, quantity: number];

/** Facts about a delivery that its stock batch keeps. */
export interface BatchDetails { receiptId: number; receivedAt: string; lot: string | null; expiry: string | null }

export interface StockChange {
  productId: number;
  /** Positive adds stock, negative removes it. */
  quantity: number;
  type: string;
  reason: string;
  userId: number;
  /** Puts stock back into the batches it came from instead of making a new batch. */
  restore?: Allocation[];
  /** Set when the stock comes from a supplier's delivery. */
  batch?: BatchDetails;
  /** Price and cost of stock that is added, when they are not the product's own. */
  values?: { price: number; cost: number };
  /** Takes stock that sells at this price first. */
  sellingPrice?: number;
}

/**
 * The only place that changes stock. It keeps three things in step: the product's quantity, its
 * batches (used for cost and expiry) and stock_history, which is what cloud sync sends.
 */
export async function changeStock(tx: SqlDriver, change: StockChange) {
  const { productId, quantity } = change;
  const product = await tx.get<{ name: string; stock: number; cost: number; price: number; is_unlimited: number }>(
    `SELECT name, COALESCE(stock_quantity, 0) AS stock, COALESCE(cost, 0) AS cost, price, is_unlimited
     FROM products WHERE id = ? AND deleted = 0 AND COALESCE(has_variants, 0) = 0`,
    [productId],
  );
  if (!product) throw new Error('This product no longer exists.');
  if (product.is_unlimited) throw new Error(`${product.name} has unlimited stock, so it is not counted.`);
  if (!Number.isFinite(quantity) || quantity === 0) throw new Error('Enter a quantity greater than 0.');
  if (quantity < 0 && round6(product.stock + quantity) < 0) {
    throw new Error(`Only ${formatQuantity(product.stock)} in stock.`);
  }

  const now = utcNow();
  await tx.run(
    `INSERT INTO stock_history (product_id, quantity_change, change_type, reason, user_id, uuid, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [productId, quantity, change.type, change.reason, change.userId, randomUUID(), now],
  );
  // updated_at stays as it is: it marks edits to the product itself. If a sale moved it, sync would think this
  // phone's price is the newest and undo a price change made on another device.
  await tx.run('UPDATE products SET stock_quantity = ROUND(stock_quantity + ?, 6) WHERE id = ?', [quantity, productId]);

  if (quantity < 0) return takeFromBatches(tx, productId, -quantity, product.cost, now, change.sellingPrice);
  if (change.restore) {
    for (const [batchId, amount] of change.restore) {
      await tx.run(
        'UPDATE stock_batches SET quantity_remaining = ROUND(quantity_remaining + ?, 6), updated_at = ? WHERE id = ?',
        [amount, now, batchId],
      );
    }
  } else {
    await addBatch(tx, productId, quantity, change.values?.cost ?? product.cost, change.values?.price ?? product.price, change.batch?.receivedAt ?? localNow(), change.batch);
  }
  return { unitCost: product.cost, allocations: [] as Allocation[] };
}

/**
 * A stock change that already happened on another device. It is never refused, so stock can go below zero when two
 * devices sell the last item. The uuid makes sure the same change is not counted twice. `counted` means the
 * product's stock already includes it, so it is only written down.
 */
export async function applyRemoteStock(tx: SqlDriver, change: {
  productId: number; quantity: number; type: string; reason: string | null; uuid: string; updatedAt: string; counted?: boolean;
  batch?: BatchDetails & { cost: number; price: number };
}): Promise<boolean> {
  const { productId, quantity, batch } = change;
  const { changes } = await tx.run(
    `INSERT OR IGNORE INTO stock_history (product_id, quantity_change, change_type, reason, uuid, updated_at, created_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, datetime(?6, 'localtime'))`,
    [productId, quantity, change.type, change.reason, change.uuid, change.updatedAt],
  );
  if (!changes || change.counted) return !!changes;
  const product = await tx.get<{ stock: number; cost: number; price: number; is_unlimited: number }>(
    'SELECT ROUND(COALESCE(stock_quantity, 0) + ?, 6) AS stock, COALESCE(cost, 0) AS cost, price, is_unlimited FROM products WHERE id = ?',
    [quantity, productId],
  );
  if (!product || product.is_unlimited) return true;
  await tx.run('UPDATE products SET stock_quantity = ? WHERE id = ?', [product.stock, productId]);
  if (batch) await addBatch(tx, productId, quantity, batch.cost, batch.price, batch.receivedAt, batch);
  // Batches must add up to the stock on hand
  const held = await tx.get<{ n: number }>(
    'SELECT COALESCE(SUM(quantity_remaining), 0) AS n FROM stock_batches WHERE product_id = ? AND deleted = 0', [productId],
  );
  const missing = round6(Math.max(product.stock, 0) - held!.n);
  if (missing < 0) await takeFromBatches(tx, productId, -missing, product.cost, utcNow());
  if (missing > 0) await addBatch(tx, productId, missing, product.cost, product.price, localNow());
  return true;
}

/** Takes the soonest-expiring stock first, then the oldest. Returns the average cost of what was taken. */
async function takeFromBatches(tx: SqlDriver, productId: number, quantity: number, productCost: number, now: string, sellingPrice?: number) {
  const batches = await tx.all<{ id: number; remaining: number; unit_cost: number }>(
    `SELECT b.id, b.quantity_remaining AS remaining, b.unit_cost FROM stock_batches b JOIN products p ON p.id = b.product_id
     WHERE b.product_id = ?1 AND b.quantity_remaining > 0 AND b.deleted = 0
     ORDER BY ?2 IS NOT NULL AND ABS(CASE WHEN b.unit_price > 0 THEN b.unit_price ELSE p.price END - ?2) >= 0.005,
       COALESCE(NULLIF(b.expire_date, ''), '9999-12-31'), b.received_at, b.id`,
    [productId, sellingPrice ?? null],
  );
  const allocations: Allocation[] = [];
  let left = quantity;
  let total = 0;
  for (const batch of batches) {
    if (left <= 0) break;
    const take = Math.min(left, batch.remaining);
    await tx.run(
      'UPDATE stock_batches SET quantity_remaining = ROUND(quantity_remaining - ?, 6), updated_at = ? WHERE id = ?',
      [take, now, batch.id],
    );
    allocations.push([batch.id, take]);
    total += take * (batch.unit_cost || productCost);
    left = round6(left - take);
  }
  total += left * productCost;
  return { unitCost: round6(total / quantity), allocations };
}

export async function addBatch(
  tx: SqlDriver, productId: number, quantity: number, cost: number, price: number, receivedAt: string, details?: BatchDetails,
) {
  const now = utcNow();
  await tx.run(
    `INSERT INTO stock_batches (product_id, quantity_received, quantity_remaining, unit_cost, unit_price,
       received_at, created_at, updated_at, deleted, uuid, stock_receipt_id, lot_number, expire_date)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`,
    [productId, quantity, quantity, cost, price, receivedAt, now, now, randomUUID(),
      details?.receiptId ?? null, details?.lot ?? null, details?.expiry ?? null],
  );
}

export const REMOVAL_TYPES = [
  { value: 'manual_removal', label: 'Recount' },
  { value: 'wastage', label: 'Wastage' },
  { value: 'damage', label: 'Damage' },
  { value: 'theft', label: 'Theft' },
] as const;
export type AdjustmentType = 'manual_addition' | (typeof REMOVAL_TYPES)[number]['value'];

export async function adjustStock(
  db: Database, actor: Actor, productId: number, type: AdjustmentType, quantity: number, reason: string,
): Promise<void> {
  requireInventory(actor);
  if (quantity <= 0) throw new Error('Enter a quantity greater than 0.');
  if (!reason.trim()) throw new Error('Enter a reason.');
  const signed = type === 'manual_addition' ? quantity : -quantity;
  await db.write(async (tx) => {
    await requireWholeQuantity(tx, productId, quantity);
    await changeStock(tx, { productId, quantity: signed, type, reason: reason.trim(), userId: actor.id });
    await logAction(tx, actor, 'STOCK_ADJUST', {
      type: 'product', id: productId, details: `${signed > 0 ? '+' : ''}${formatQuantity(signed)}: ${reason.trim()}`,
    });
  });
}

/** Only products sold by a unit such as KG can have part quantities. */
export async function requireWholeQuantity(tx: Pick<SqlDriver, 'get'>, productId: number, quantity: number) {
  if (Number.isInteger(quantity)) return;
  const row = await tx.get<{ product_type: string }>('SELECT product_type FROM products WHERE id = ?', [productId]);
  if (row?.product_type !== 'unit') throw new Error('This product is counted in whole numbers.');
}

export interface StockHistoryRow {
  id: number;
  created_at: string;
  quantity_change: number;
  change_type: string;
  reason: string | null;
  username: string | null;
}

export const getStockHistory = (db: Database, productId: number, limit = 50) =>
  db.all<StockHistoryRow>(
    `SELECT h.id, h.created_at, h.quantity_change, h.change_type, h.reason, u.username
     FROM stock_history h LEFT JOIN users u ON u.id = h.user_id
     WHERE h.product_id = ? AND h.deleted = 0 ORDER BY h.id DESC LIMIT ?`,
    [productId, limit],
  );

export function requireInventory(actor: Actor) {
  if (!can(actor, 'can_manage_inventory')) throw new Error('You do not have permission to manage inventory.');
}
