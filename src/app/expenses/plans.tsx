import { useCallback, useState } from 'react';
import { addPlan, cancelPlan, listExpenseCategories, listPlans, RANGE_TYPES, type RangeType } from '@/services/expenses';
import { formatMoney } from '@/services/money';
import { parseNumber } from '@/services/numbers';
import { useReady, useUser } from '@/stores/app';
import { Body, Button, Card, Choice, Field, Message, Screen, useAction } from '@/ui/components';
import { confirm } from '@/ui/confirm';
import { dayFromToday } from '@/ui/dates';
import { useLoad } from '@/ui/useLoad';

const EMPTY = { description: '', amount: '', category: '', range: 'monthly' as RangeType, periods: '12', endDate: '', notes: '' };

export default function PlansScreen() {
  const { db, settings } = useReady();
  const user = useUser();
  const [form, setForm] = useState({ ...EMPTY, date: dayFromToday() });
  const { data, error: loadError, reload } = useLoad(useCallback(async () => {
    const [plans, categories] = await Promise.all([listPlans(db), listExpenseCategories(db)]);
    return { plans, categories };
  }, [db]), { live: true });
  const { busy, error, run } = useAction();
  const stop = useAction();
  const set = (changes: Partial<typeof form>) => setForm({ ...form, ...changes });
  const save = () => run(async () => {
    await addPlan(db, user, {
      categoryId: Number(form.category) || null, description: form.description, amount: parseNumber(form.amount, 'Amount', 999_999_999), date: form.date.trim(),
      notes: form.notes, range: form.range, periods: parseNumber(form.periods, 'How many times'), endDate: form.endDate.trim(),
    });
    setForm({ ...EMPTY, date: dayFromToday() });
    reload();
  });
  return (
    <Screen>
      <Card title="Add a repeating expense">
        <Field label="What is it for?" required value={form.description} onChangeText={(description) => set({ description })} />
        <Field label="Amount each time" required value={form.amount} onChangeText={(amount) => set({ amount })} keyboardType="decimal-pad" />
        <Choice label="Repeats" value={form.range} options={RANGE_TYPES} onChange={(range) => set({ range })} />
        <Field label="First day" required placeholder="YYYY-MM-DD" value={form.date} onChangeText={(date) => set({ date })} />
        {form.range === 'custom'
          ? <Field label="Last day" required placeholder="YYYY-MM-DD" value={form.endDate} onChangeText={(endDate) => set({ endDate })} />
          : <Field label="How many times" required value={form.periods} onChangeText={(periods) => set({ periods })} keyboardType="number-pad" />}
        <Choice
          label="Category" value={form.category} onChange={(category) => set({ category })}
          options={[{ value: '', label: 'None' }, ...(data?.categories ?? []).map((c) => ({ value: String(c.id), label: c.name }))]}
        />
        <Field label="Notes (optional)" value={form.notes} onChangeText={(notes) => set({ notes })} />
        <Message text={error} />
        <Button title="Save" onPress={save} busy={busy} />
      </Card>
      <Message text={loadError || stop.error} />
      {data?.plans.map((p) => (
        <Card key={p.id} title={`${p.purpose}  •  ${formatMoney(p.amount, settings)}`}>
          <Body>
            {RANGE_TYPES.find((r) => r.value === p.range_type)?.label}  •  {p.category}{'\n'}{p.start_date} to {p.end_date}{'\n'}
            {p.posted} of {p.total} counted{p.status === 'cancelled' ? '  •  Stopped' : p.next ? `  •  Next: ${p.next}` : '  •  Finished'}
          </Body>
          {p.status === 'active' && p.next ? (
            <Button
              title="Stop" variant="danger" disabled={stop.busy}
              onPress={() => confirm(`Stop ${p.purpose}?`, 'Past expenses stay. The ones still to come are removed.', 'Stop', () => void stop.run(async () => {
                await cancelPlan(db, user, p.id);
                reload();
              }))}
            />
          ) : null}
        </Card>
      ))}
    </Screen>
  );
}
