import { create } from 'zustand';
import {
  addToCart, getPriceTiers, getSellable, NO_EXTRAS, type Amount, type CartLine, type Extras, type OrderType, type Sellable,
} from '@/services/cart';
import { addCustomItem, customProductId } from '@/services/customItems';
import { holdOrder, takeHeld } from '@/services/heldOrders';
import { round6 } from '@/services/numbers';
import type { OpenBill } from '@/services/sales';
import type { Actor } from '@/services/permissions';
import { loadTableLines, saveTableOrder } from '@/services/tableOrders';
import { useApp } from './app';

interface Order {
  lines: CartLine[];
  orderType: OrderType;
  table: { id: number; number: number } | null;
  /** From the last kitchen ticket of this order. */
  orderNumber: number | null;
  wholesale: boolean;
  billDiscount: Amount | null;
  waiveCharge: boolean;
  /** A charge typed for this bill, instead of the one in Settings. */
  customCharge: Amount | null;
  /** Table Bill and Counter Bill. */
  extras: Extras;
  customer: { name: string; phone: string };
  /** A manager who allowed discounts on this bill. */
  approvedBy: Actor | null;
  /** A saved bill that gets these lines, instead of a new one. */
  bill: OpenBill | null;
}

interface CartStore extends Order {
  set: (changes: Partial<Omit<Order, 'lines' | 'table'>>) => void;
  /** Changes the lines one step at a time, so quick taps are never lost. A table's order is saved as well. */
  change: (work: (lines: CartLine[]) => CartLine[] | Promise<CartLine[]>) => Promise<void>;
  /** `price` is the one the cashier chose, when the stock has more than one. */
  add: (product: Pick<Sellable, 'id'>, quantity: number, like?: CartLine, price?: number) => Promise<void>;
  /** Adds an amount without a product. */
  addAmount: (name: string, amount: number) => Promise<void>;
  openBill: (bill: OpenBill) => Promise<void>;
  openTable: (table: { id: number; number: number }) => Promise<void>;
  /** Puts the bill aside and starts a new one. `total` is only shown in the list. */
  hold: (total: number) => Promise<void>;
  /** Goes on with a bill that was put aside. */
  resume: (heldId: number) => Promise<void>;
  /** Changes a table's order from outside this screen. Waits its turn, and shows the result if that table is open here. */
  changeTable: (tableId: number, work: () => Promise<CartLine[]>) => Promise<void>;
  /** Work that uses the whole order, such as payment. Nothing else can change the order meanwhile. */
  alone: <T>(work: () => Promise<T>) => Promise<T>;
  /** Starts a new bill. An order on a table stays on the table. */
  reset: (orderType?: OrderType) => void;
}

const EMPTY: Order = {
  lines: [], orderType: 'takeaway', table: null, orderNumber: null, wholesale: false, billDiscount: null, waiveCharge: false, customCharge: null, extras: NO_EXTRAS,
  customer: { name: '', phone: '' }, approvedBy: null, bill: null,
};

const session = () => {
  const { phase, user } = useApp.getState();
  if (phase.status !== 'ready' || !user) throw new Error('Please sign in again.');
  return { db: phase.db, user };
};

export const useCart = create<CartStore>((set, get) => {
  let queue: Promise<unknown> = Promise.resolve();
  const enqueue = <T>(job: () => Promise<T>) => {
    const result = queue.then(job);
    queue = result.catch(() => undefined);
    return result;
  };

  return {
    ...EMPTY,
    set: (changes) => set(changes),

    change: (work) => enqueue(async () => {
      const { db, user } = session();
      const lines = await work(get().lines);
      const { table } = get();
      if (table) await saveTableOrder(db, user, table.id, lines);
      set({ lines });
    }),

    add: (product, quantity, like, price) => get().change(async (lines) => {
      if (like?.custom) return lines.map((l) => (l.key === like.key ? { ...l, quantity: round6(l.quantity + quantity) } : l));
      const { db } = session();
      const [fresh, tiers] = await Promise.all([getSellable(db, product.id), getPriceTiers(db, product.id)]);
      if (!fresh) throw new Error('This product is no longer sold.');
      return addToCart(lines, fresh, quantity, tiers, { wholesale: get().wholesale, like, price });
    }),

    addAmount: (name, amount) => get().change(async (lines) => addCustomItem(lines, await customProductId(session().db), name, amount)),

    openBill: (bill) => enqueue(async () => {
      if (get().bill?.id === bill.id) return;
      if (get().lines.length || get().bill || get().table) throw new Error(`Finish or clear the current bill before you open bill ${bill.invoice_number}.`);
      set({ ...EMPTY, orderType: get().orderType, bill });
    }),

    openTable: (table) => enqueue(async () => {
      const { db, user } = session();
      if (get().bill) throw new Error(`Bill ${get().bill!.invoice_number} is open. Finish or close it first.`);
      const saved = await loadTableLines(db, table.id);
      const current = get();
      const unsaved = current.table ? [] : current.lines;
      if (unsaved.length && saved.length) throw new Error('This table already has an order. Finish or clear the current bill first.');
      if (unsaved.length) await saveTableOrder(db, user, table.id, unsaved);
      if (unsaved.length) set({ table, orderType: 'dine_in', waiveCharge: false, customCharge: null });
      else set({ ...EMPTY, wholesale: current.wholesale, lines: saved, table, orderType: 'dine_in' });
    }),

    alone: (work) => enqueue(work),

    hold: (total) => enqueue(async () => {
      const { db, user } = session();
      const { lines, orderType, table, orderNumber, wholesale, billDiscount, waiveCharge, customCharge, extras, customer, approvedBy, bill } = get();
      if (table) throw new Error('This order already waits on its table.');
      if (bill) throw new Error(`Bill ${bill.invoice_number} is open. Finish or close it first.`);
      await holdOrder(db, user, { lines, orderType, orderNumber, wholesale, billDiscount, waiveCharge, customCharge, extras, customer, approvedBy }, total);
      set({ ...EMPTY, orderType });
    }),

    resume: (heldId) => enqueue(async () => {
      const current = get();
      if (current.bill || (current.lines.length && !current.table)) throw new Error('Finish, hold or clear the current bill first.');
      // An order on a table stays on the table
      set({ ...EMPTY, ...(await takeHeld(session().db, heldId)) });
    }),

    changeTable: (tableId, work) => enqueue(async () => {
      const lines = await work();
      if (get().table?.id === tableId) set({ lines });
    }),

    reset: (orderType = 'takeaway') => set({ ...EMPTY, orderType }),
  };
});

// The next person to sign in must not find someone else's bill
useApp.subscribe((state, before) => {
  const { phase } = state;
  const noTables = phase.status === 'ready' && (phase.settings.restaurant_mode !== '1' || phase.settings.table_management_enabled !== '1');
  if ((before.user && !state.user) || (noTables && useCart.getState().table)) useCart.getState().reset();
});
