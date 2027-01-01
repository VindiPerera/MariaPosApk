import type { Database } from '@/db/database';
import { refreshCheques } from './cheques';
import { can, canOpen, type Actor } from './permissions';
import { visible } from './salesLimit';

export interface Alerts { lowStock: number; cheques: number }

/** What needs attention, for the home page. Cheques count from the day before their date, as on the desktop. */
export async function getAlerts(db: Database, actor: Actor): Promise<Alerts> {
  const bank = canOpen(actor, 'can_manage_bank');
  if (bank) await refreshCheques(db);
  const count = async (sql: string) => (await db.get<{ n: number }>(sql))!.n;
  return {
    lowStock: can(actor, 'can_manage_inventory') ? await count(
      'SELECT COUNT(*) AS n FROM products WHERE stock_quantity <= min_stock_level AND is_active = 1 AND deleted = 0 AND is_unlimited = 0 AND COALESCE(has_variants, 0) = 0') : 0,
    cheques: bank ? await count(
      `SELECT COUNT(*) AS n FROM ${visible(actor.salesLimit).cheques} WHERE deleted = 0 AND status = 'pending' AND cheque_date <= date('now', 'localtime', '+1 day')`) : 0,
  };
}
