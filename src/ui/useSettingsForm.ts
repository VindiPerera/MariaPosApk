import { router } from 'expo-router';
import { useState } from 'react';
import { saveSettings, type SettingKey, type Settings } from '@/services/settings';
import { useApp, useReady, useUser } from '@/stores/app';
import { useAction } from './components';

/** Edits a few settings together and saves them in one step. */
export function useSettingsForm<K extends SettingKey>(keys: readonly K[]) {
  const { db, settings } = useReady();
  const user = useUser();
  const reload = useApp((s) => s.reload);
  const [values, setValues] = useState(
    () => Object.fromEntries(keys.map((key) => [key, settings[key]])) as Pick<Settings, K>,
  );
  const { busy, error, run } = useAction();

  const set = (key: K, value: string) => setValues((v) => ({ ...v, [key]: value }));
  const bind = (key: K) => ({ value: values[key], onChangeText: (value: string) => set(key, value) });
  const save = () => run(async () => {
    await saveSettings(db, user, values as Partial<Settings>);
    await reload();
    router.back();
  });
  return { values, set, bind, save, busy, error };
}
