import { create } from 'zustand';
import type { ReceiveLine } from '@/services/suppliers';
import { useApp } from './app';

/** A delivery being typed in. Kept here so leaving the page does not lose a long list. */
interface DeliveryDraft {
  supplier: { id: number; name: string } | null;
  lines: ReceiveLine[];
  set: (changes: Partial<Pick<DeliveryDraft, 'supplier' | 'lines'>>) => void;
  reset: () => void;
}

export const useDelivery = create<DeliveryDraft>((set) => ({
  supplier: null, lines: [],
  set: (changes) => set(changes),
  reset: () => set({ supplier: null, lines: [] }),
}));

// The next person to sign in must not find someone else's list
useApp.subscribe((state, before) => { if (before.user && !state.user) useDelivery.getState().reset(); });
