import { useCallback, useEffect, useRef } from 'react';
import { Alert, AppState } from 'react-native';
import { useApp } from '@/stores/app';
import { useCart } from '@/stores/cart';

const CHECK_EVERY = 30_000;

/**
 * Signs the person out when nobody has touched the app for the time in the settings.
 * An open bill is never thrown away: it waits until the bill is finished. Returns what to call on every touch.
 */
export function useAutoSignOut() {
  const signedIn = useApp((s) => !!s.user);
  const minutes = useApp((s) => (s.phase.status === 'ready' ? Number(s.phase.settings.auto_signout) : 0));
  const last = useRef(0);
  const touched = useCallback(() => { last.current = Date.now(); }, []);
  useEffect(() => {
    if (!signedIn || !minutes) return;
    touched();
    const check = () => {
      if (Date.now() - last.current < minutes * 60_000 || useCart.getState().lines.length) return;
      useApp.getState().signOut();
      Alert.alert('Signed out', `Nobody used the app for ${minutes} minutes.`);
    };
    const timer = setInterval(check, CHECK_EVERY);
    // Timers stand still while the app is in the background
    const listener = AppState.addEventListener('change', (state) => { if (state === 'active') check(); });
    return () => { clearInterval(timer); listener.remove(); };
  }, [signedIn, minutes, touched]);
  return touched;
}
