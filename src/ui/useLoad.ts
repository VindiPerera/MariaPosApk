import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { errorMessage } from '@/stores/app';
import { useSync } from '@/stores/sync';

/**
 * Loads data when the screen is shown, again when it is returned to, and when `load` changes.
 * Wrap `load` in useCallback. Answers to an older request are ignored.
 * `live` also loads again after a cloud sync. Only for lists: a form would lose what is being typed.
 */
export function useLoad<T>(load: () => Promise<T>, { live = false } = {}) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const [version, setVersion] = useState(0);
  const round = useSync((s) => (live ? s.round : 0));

  useFocusEffect(useCallback(() => {
    let current = true;
    void version;
    void round;
    load().then(
      (value) => { if (current) { setData(value); setError(''); } },
      (e) => { if (current) setError(errorMessage(e)); },
    );
    return () => { current = false; };
  }, [load, version, round]));

  const reload = useCallback(() => setVersion((v) => v + 1), []);
  return { data, error, reload };
}
