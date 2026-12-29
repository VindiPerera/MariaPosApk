import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { errorMessage } from '@/stores/app';

/**
 * Loads data when the screen is shown, again when it is returned to, and when `load` changes.
 * Wrap `load` in useCallback. Answers to an older request are ignored.
 */
export function useLoad<T>(load: () => Promise<T>) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const [version, setVersion] = useState(0);

  useFocusEffect(useCallback(() => {
    let current = true;
    void version;
    load().then(
      (value) => { if (current) { setData(value); setError(''); } },
      (e) => { if (current) setError(errorMessage(e)); },
    );
    return () => { current = false; };
  }, [load, version]));

  const reload = useCallback(() => setVersion((v) => v + 1), []);
  return { data, error, reload };
}
