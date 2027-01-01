import { create } from 'zustand';
import { parseWeight } from '@/services/scale';
import type { Settings } from '@/services/settings';
import { Lan } from '../../modules/lan';
import { errorMessage } from './app';

/** An older weight can be from the product before. */
const FRESH_MS = 3_000;

interface ScaleStore {
  running: boolean;
  /** Scales that are connected now. */
  connected: number;
  error: string;
  /** kg */
  weight: number | null;
  at: number;
}

const OFF: ScaleStore = { running: false, connected: 0, error: '', weight: null, at: 0 };
export const useScale = create<ScaleStore>(() => OFF);

export const freshWeight = () => {
  const { weight, at } = useScale.getState();
  return weight !== null && Date.now() - at < FRESH_MS ? weight : null;
};

/** Listens to the scale until the returned function is called. */
export function runScale(port: number, unit: Settings['scale_unit']): () => void {
  const set = useScale.setState;
  if (!Lan) {
    set({ error: 'A network scale does not work on this device.' });
    return () => undefined;
  }
  const lan = Lan;
  let stopped = false;
  const lines = lan.addListener('onScaleLine', ({ line }) => {
    const weight = parseWeight(line, unit);
    if (weight !== null) set({ weight, at: Date.now() });
  });
  const connections = lan.addListener('onScaleConnected', ({ count }) => set({ connected: count }));
  lan.startScale(port).then(
    () => { if (!stopped) set({ running: true, error: '' }); },
    (e) => { if (!stopped) set({ running: false, error: errorMessage(e) }); },
  );
  return () => {
    stopped = true;
    lines.remove();
    connections.remove();
    void lan.stopScale();
    set(OFF);
  };
}
