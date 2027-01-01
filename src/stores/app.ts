import { Alert } from 'react-native';
import { create } from 'zustand';
import type { Database } from '@/db/database';
import { openDatabase, switchDatabase } from '@/db/open';
import { getLicenseStatus, refreshLicense, type LicenseStatus } from '@/services/license';
import type { Actor } from '@/services/permissions';
import { loadSettings, type Settings } from '@/services/settings';
import { syncFinished } from '@/services/sync';
import { addAdmin2, hasUsers } from '@/services/users';
import { loadWaiterLink, type WaiterLink } from '@/services/waiterClient';

type Phase =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; db: Database; settings: Settings; license: LicenseStatus; needsSetup: boolean; waiter: WaiterLink | null };

export type Business = 'shop' | 'restaurant';
export const BUSINESSES = [{ value: 'shop', label: 'Shop' }, { value: 'restaurant', label: 'Restaurant or café' }] as const;

interface AppStore {
  phase: Phase;
  user: Actor | null;
  /** Chosen on a new phone, before the shop is set up. */
  business: Business;
  setBusiness: (business: Business) => void;
  start: () => Promise<void>;
  /** Re-reads saved settings, license and setup state after something changed. */
  reload: () => Promise<void>;
  /** Changes to a restored database. Everyone is signed out, because its users can be different. */
  replaceDatabase: (name: string) => Promise<void>;
  signIn: (user: Actor) => void;
  signOut: () => void;
}

const readState = async (db: Database) => {
  const [settings, license, anyUser, waiter] = await Promise.all([loadSettings(db), getLicenseStatus(db), hasUsers(db), loadWaiterLink(db)]);
  if (anyUser) await addAdmin2(db);
  return { status: 'ready' as const, db, settings, license, needsSetup: !anyUser, waiter };
};

export const useApp = create<AppStore>((set, get) => ({
  phase: { status: 'loading' },
  user: null,
  business: 'shop',
  setBusiness: (business) => set({ business }),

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

  replaceDatabase: async (name) => {
    set({ phase: { status: 'loading' }, user: null });
    await syncFinished();
    try {
      await switchDatabase(name);
      Alert.alert('Restore finished', 'Sign in with a username and password from the backup.');
    } catch {
      Alert.alert('The backup was not restored', 'Everything is as it was before.');
    }
    await get().start();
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
