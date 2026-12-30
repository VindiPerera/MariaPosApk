import { AppState } from 'react-native';
import { create } from 'zustand';
import { getSyncStatus, sync, type SyncStatus } from '@/services/sync';
import { useApp } from './app';

interface SyncStore {
  busy: boolean;
  status: SyncStatus | null;
  /** Shows the result of the last sync, also from before the app was closed. */
  loadStatus: () => Promise<void>;
  syncNow: () => Promise<void>;
}

export const useSync = create<SyncStore>((set, get) => ({
  busy: false,
  status: null,
  loadStatus: async () => {
    const { phase } = useApp.getState();
    if (phase.status === 'ready') set({ status: await getSyncStatus(phase.db) });
  },
  syncNow: async () => {
    const { phase, reload } = useApp.getState();
    if (phase.status !== 'ready' || get().busy) return;
    set({ busy: true });
    try {
      set({ status: await sync(phase.db) });
      await reload(); // other devices can change settings
    } finally {
      set({ busy: false });
    }
  },
}));

/** Syncs without being asked, if the shop has a license and automatic sync is on. */
export function autoSync(): void {
  const { phase, user } = useApp.getState();
  if (phase.status !== 'ready' || !user || AppState.currentState !== 'active') return;
  if (phase.settings.cloud_auto_sync !== '1' || !phase.license.valid || phase.license.kind !== 'license') return;
  void useSync.getState().syncNow().catch(() => undefined);
}

let timer: ReturnType<typeof setTimeout> | undefined;

/** After a sale. Waits a little, so sales made right after each other go together. */
export function syncSoon(): void {
  clearTimeout(timer);
  timer = setTimeout(autoSync, 5_000);
}

export const describeSync = (status: SyncStatus) =>
  (status.ok ? `Last synced ${status.at.slice(0, 16).replace('T', ' ')}` : `Not synced: ${status.message}`);
