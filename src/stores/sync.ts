import { AppState } from 'react-native';
import { create } from 'zustand';
import { getSyncStatus, sync, type SyncStatus } from '@/services/sync';
import { useApp } from './app';

interface SyncStore {
  busy: boolean;
  status: SyncStatus | null;
  /** Goes up after every sync that worked, so open lists can show what came in. */
  round: number;
  /** Shows the result of the last sync, also from before the app was closed. */
  loadStatus: () => Promise<void>;
  syncNow: () => Promise<void>;
}

export const useSync = create<SyncStore>((set, get) => ({
  busy: false,
  status: null,
  round: 0,
  loadStatus: async () => {
    const { phase } = useApp.getState();
    if (phase.status === 'ready') set({ status: await getSyncStatus(phase.db) });
  },
  syncNow: async () => {
    const { phase, reload } = useApp.getState();
    if (phase.status !== 'ready' || get().busy) return;
    set({ busy: true });
    try {
      const status = await sync(phase.db);
      set({ status });
      await reload(); // other devices can change settings
      if (status.steps?.push === 'ok') set({ round: get().round + 1 });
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

const STALE_MINUTES = 10;

/** One line about the sync, as at the bottom of the desktop's menu. */
export function describeSync(status: SyncStatus, now = Date.now()): string {
  if (status.steps && status.steps.push !== 'ok') return `Not synced: ${status.message}`;
  if (!status.ok) return `Needs attention: ${status.message}`;
  const minutes = Math.floor((now - new Date(status.at.replace(' ', 'T')).getTime()) / 60_000);
  if (minutes < 1) return 'Last synced just now';
  if (minutes < 60) return `Last synced ${minutes} min ago${minutes > STALE_MINUTES ? '. Check the internet' : ''}`;
  return `Last synced ${status.at.slice(0, 16).replace('T', ' ')}`;
}
