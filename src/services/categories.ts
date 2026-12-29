import { randomUUID } from 'expo-crypto';
import type { Database } from '@/db/database';
import type { Actor } from './permissions';
import { requireInventory } from './stock';
import { utcNow } from './time';

export interface Category { id: number; name: string; products: number }

export const listCategories = (db: Database) =>
  db.all<Category>(
    `SELECT c.id, c.name, (SELECT COUNT(*) FROM products p
       WHERE p.category_id = c.id AND p.is_active = 1 AND p.parent_id IS NULL) AS products
     FROM categories c WHERE c.is_active = 1 AND c.deleted = 0 ORDER BY c.name COLLATE NOCASE`,
  );

export async function saveCategory(db: Database, actor: Actor, value: string, id?: number): Promise<void> {
  requireInventory(actor);
  const name = value.trim();
  if (!name) throw new Error('Enter the category name.');
  await db.write(async (tx) => {
    if (await tx.get('SELECT 1 AS found FROM categories WHERE name = ? COLLATE NOCASE AND id != ?', [name, id ?? 0])) {
      throw new Error('That category already exists.');
    }
    if (id) await tx.run('UPDATE categories SET name = ?, updated_at = ? WHERE id = ?', [name, utcNow(), id]);
    else await tx.run('INSERT INTO categories (name, uuid, updated_at) VALUES (?, ?, ?)', [name, randomUUID(), utcNow()]);
  });
}

/** A real delete, as on the desktop: categories are not synced on their own. */
export async function deleteCategory(db: Database, actor: Actor, id: number): Promise<void> {
  requireInventory(actor);
  await db.write(async (tx) => {
    const used = await tx.get<{ n: number }>('SELECT COUNT(*) AS n FROM products WHERE category_id = ? AND is_active = 1', [id]);
    if (used?.n) throw new Error(`${used.n} product(s) use this category. Move them to another category first.`);
    // Deleted products may still point here, and foreign keys are enforced
    await tx.run('UPDATE products SET category_id = NULL WHERE category_id = ?', [id]);
    await tx.run('DELETE FROM categories WHERE id = ?', [id]);
  });
}
