import { randomUUID } from 'expo-crypto';
import { create } from 'zustand';
import { createWaiterClient, type Menu, type MenuItem, type WaiterLink } from '@/services/waiterClient';
import { Lan } from '../../modules/lan';
import { useReady } from './app';

export interface DraftLine { item: MenuItem; quantity: number; note: string }
interface Draft { requestId: string; lines: DraftLine[] }

interface WaiterStore {
  menu: Menu | null;
  /** What was tapped for each table but not sent yet. */
  drafts: Record<string, Draft>;
  setDraft: (tableId: string, lines: DraftLine[]) => void;
}

export const useWaiter = create<WaiterStore>((set) => ({
  menu: null,
  drafts: {},
  // A changed order is a new one. An unchanged one keeps its id, so sending it twice is safe.
  setDraft: (tableId, lines) => set((s) => ({ drafts: { ...s.drafts, [tableId]: { requestId: randomUUID(), lines } } })),
}));

export const connect = (link: WaiterLink) => createWaiterClient((to, method, path, body) => {
  if (!Lan) throw new Error('This does not work on this device.');
  return Lan.send(to.host, to.port, method, path, `Bearer ${to.pin}`, body, 25_000);
}, link);

/** For the waiter screens, which are only shown on a connected phone. */
export function useWaiterLink(): WaiterLink {
  const { waiter } = useReady();
  if (!waiter) throw new Error('This phone is not connected to a main POS.');
  return waiter;
}
