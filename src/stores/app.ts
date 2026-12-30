import { create } from 'zustand';
import type { Database } from '@/db/database';
import { openDatabase } from '@/db/open';
import { getLicenseStatus, refreshLicense, type LicenseStatus } from '@/services/license';
import type { Actor } from '@/services/permissions';
import { loadSettings, type Settings } from '@/services/settings';
import { hasUsers } from '@/services/users';
import { loadWaiterLink, type WaiterLink } from '@/services/waiterClient';

type Phase =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; db: Database; settings: Settings; license: LicenseStatus; needsSetup: boolean; waiter: WaiterLink | null };

interface AppStore {
  phase: Phase;
  user: Actor | null;
  start: () => Promise<void>;
  /** Re-reads saved settings, license and setup state after something changed. */
  reload: () => Promise<void>;
  signIn: (user: Actor) => void;
  signOut: () => void;
}

const readState = async (db: Database) => {
  const [settings, license, anyUser, waiter] = await Promise.all([loadSettings(db), getLicenseStatus(db), hasUsers(db), loadWaiterLink(db)]);
  return { status: 'ready' as const, db, settings, license, needsSetup: !anyUser, waiter };
};

export const useApp = create<AppStore>((set, get) => ({
  phase: { status: 'loading' },
  user: null,

  start: async () => {
    set({ phase: { status: 'loading' } });
    try {
      const db = await openDatabase();
      set({ phase: await readState(db) });
      // Never makes the user wait: the saved license is used until the server answers
      refreshLicense(db)
        .then((answered) => (answered ? get().reload() : undefined))
        .catch(() => undefined);
    } catch (error) {
      set({ phase: { status: 'error', message: errorMessage(error) } });
    }
  },

  reload: async () => {
    const { phase } = get();
    if (phase.status === 'ready') set({ phase: await readState(phase.db) });
  },

  signIn: (user) => set({ user }),
  signOut: () => set({ user: null }),
}));

export const errorMessage = (error: unknown) =>
  error instanceof Error ? error.message : 'Something went wrong. Please try again.';

/** For screens, which are only shown once the app is ready. */
export function useReady() {
  const phase = useApp((s) => s.phase);
  if (phase.status !== 'ready') throw new Error('The app is not ready yet.');
  return phase;
}

/** For screens that are only shown after login. */
export function useUser(): Actor {
  const user = useApp((s) => s.user);
  if (!user) throw new Error('No user is signed in.');
  return user;
}
