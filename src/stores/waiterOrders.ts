import { create } from 'zustand';
import type { KotTicket } from '@/services/kot';
import { createWaiterServer, WAITER_PORT } from '@/services/waiterServer';
import type { Database } from '@/db/database';
import { Lan } from '../../modules/lan';
import { errorMessage } from './app';
import { useCart } from './cart';

interface WaiterOrdersStore {
  running: boolean;
  error: string;
  /** Tickets from waiters that nobody here has looked at yet, oldest first. */
  tickets: KotTicket[];
  done: (id: number) => void;
}

export const useWaiterOrders = create<WaiterOrdersStore>((set) => ({
  running: false,
  error: '',
  tickets: [],
  done: (id) => set((s) => ({ tickets: s.tickets.filter((t) => t.id !== id) })),
}));

/** Answers waiters' phones until the returned function is called. */
export function runWaiterServer(db: Database): () => void {
  const set = useWaiterOrders.setState;
  if (!Lan) {
    set({ error: 'Waiter phones do not work on this device.' });
    return () => undefined;
  }
  const lan = Lan;
  let stopped = false;
  const answer = createWaiterServer(db, {
    changeTable: useCart.getState().changeTable,
    onOrder: (ticket) => set((s) => ({ tickets: [...s.tickets, ticket] })),
  });
  const listener = lan.addListener('onRequest', (request) => {
    answer(request).then(
      ({ status, body }) => lan.respond(request.id, status, JSON.stringify(body)),
      () => lan.respond(request.id, 500, JSON.stringify({ error: 'The main POS had a problem. Try again.' })),
    );
  });
  lan.start(WAITER_PORT).then(
    () => { if (!stopped) set({ running: true, error: '' }); },
    (e) => { if (!stopped) set({ running: false, error: errorMessage(e) }); },
  );
  return () => {
    stopped = true;
    listener.remove();
    void lan.stop();
    set({ running: false, error: '' });
  };
}
