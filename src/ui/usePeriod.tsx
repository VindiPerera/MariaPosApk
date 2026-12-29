import { useState } from 'react';
import { isDay } from '@/services/settlement';
import { Choice, Field, Message } from './components';
import { dayFromToday } from './dates';

const PERIODS = [
  { value: 'today', label: 'Today' }, { value: 'yesterday', label: 'Yesterday' }, { value: 'week', label: '7 days' }, { value: 'days30', label: '30 days' },
  { value: 'month', label: 'This month' }, { value: 'lastMonth', label: 'Last month' }, { value: 'custom', label: 'Choose dates' },
] as const;
export type PeriodKey = (typeof PERIODS)[number]['value'];

function range(key: Exclude<PeriodKey, 'custom'>): { from: string; to: string } {
  const today = dayFromToday();
  const firstDay = `${today.slice(0, 8)}01`;
  switch (key) {
    case 'today': return { from: today, to: today };
    case 'yesterday': return { from: dayFromToday(-1), to: dayFromToday(-1) };
    case 'week': return { from: dayFromToday(-6), to: today };
    case 'days30': return { from: dayFromToday(-29), to: today };
    case 'month': return { from: firstDay, to: today };
    case 'lastMonth': {
      const last = dayFromToday(-Number(today.slice(8)));
      return { from: `${last.slice(0, 8)}01`, to: last };
    }
  }
}

/** The chosen days, and the buttons to choose them. `valid` is false while a date is half typed. */
export function usePeriod(initial: PeriodKey, onChange?: () => void) {
  const [key, setKey] = useState(initial);
  const [custom, setCustom] = useState({ from: dayFromToday(-6), to: dayFromToday() });
  const { from, to } = key === 'custom' ? custom : range(key);
  const valid = isDay(from) && isDay(to) && from <= to;
  const picker = (
    <>
      <Choice label="Period" value={key} options={PERIODS} onChange={(value) => { setKey(value); onChange?.(); }} />
      {key === 'custom' ? (
        <>
          <Field label="From" value={custom.from} onChangeText={(value) => setCustom({ ...custom, from: value })} placeholder="YYYY-MM-DD" />
          <Field label="To" value={custom.to} onChangeText={(value) => setCustom({ ...custom, to: value })} placeholder="YYYY-MM-DD" />
        </>
      ) : null}
      <Message text={valid ? '' : 'Enter both dates as YYYY-MM-DD, the earlier one first.'} />
    </>
  );
  return { from, to, valid, picker };
}
