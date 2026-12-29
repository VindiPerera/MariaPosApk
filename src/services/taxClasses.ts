import { randomUUID } from 'expo-crypto';
import type { Database } from '@/db/database';
import type { Actor } from './permissions';
import { requireInventory } from './stock';
import { utcNow } from './time';

export interface TaxClass { id: number; name: string; rate: number; split_mode: 'none' | 'cgst_sgst'; is_default: number }
export interface TaxClassInput { name: string; rate: number; split_mode: TaxClass['split_mode']; is_default: boolean }

export const listTaxClasses = (db: Database) =>
  db.all<TaxClass>(
    'SELECT id, name, rate, split_mode, is_default FROM tax_classes WHERE deleted = 0 ORDER BY is_default DESC, name',
  );

export async function saveTaxClass(db: Database, actor: Actor, input: TaxClassInput, id?: number): Promise<void> {
  requireInventory(actor);
  const name = input.name.trim();
  if (!name) throw new Error('Enter the tax name.');
  if (!(input.rate >= 0 && input.rate <= 100)) throw new Error('The rate must be from 0 to 100.');
  const now = utcNow();
  await db.write(async (tx) => {
    if (id && !input.is_default) {
      const row = await tx.get<{ is_default: number }>('SELECT is_default FROM tax_classes WHERE id = ?', [id]);
      if (row?.is_default) throw new Error('To change the default, make another tax the default.');
    }
    if (input.is_default) {
      await tx.run('UPDATE tax_classes SET is_default = 0, updated_at = ? WHERE is_default = 1 AND id != ?', [now, id ?? 0]);
    }
    const values = [name, input.rate, input.split_mode, input.is_default ? 1 : 0, now];
    if (id) {
      await tx.run('UPDATE tax_classes SET name = ?, rate = ?, split_mode = ?, is_default = ?, updated_at = ? WHERE id = ?', [...values, id]);
    } else {
      await tx.run('INSERT INTO tax_classes (name, rate, split_mode, is_default, updated_at, uuid) VALUES (?, ?, ?, ?, ?, ?)', [...values, randomUUID()]);
    }
  });
}

export async function deleteTaxClass(db: Database, actor: Actor, id: number): Promise<void> {
  requireInventory(actor);
  await db.write(async (tx) => {
    const row = await tx.get<{ is_default: number }>('SELECT is_default FROM tax_classes WHERE id = ?', [id]);
    if (row?.is_default) throw new Error('This is the default tax. Make another tax the default first.');
    const used = await tx.get<{ n: number }>('SELECT COUNT(*) AS n FROM products WHERE tax_class_id = ? AND deleted = 0', [id]);
    if (used?.n) throw new Error(`${used.n} product(s) use this tax. Change them first.`);
    await tx.run('UPDATE tax_classes SET deleted = 1, updated_at = ? WHERE id = ?', [utcNow(), id]);
  });
}
