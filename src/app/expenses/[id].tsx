import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { deleteExpense, getExpense, listExpenseCategories, saveExpense } from '@/services/expenses';
import { parseNumber } from '@/services/numbers';
import { useReady, useUser } from '@/stores/app';
import { Button, Card, Choice, Field, Message, Row, Screen, Toggle, useAction } from '@/ui/components';
import { confirm } from '@/ui/confirm';
import { dayFromToday } from '@/ui/dates';
import { useLoad } from '@/ui/useLoad';

interface Form { category: string; description: string; amount: string; date: string; notes: string }

export default function ExpenseScreen() {
  const { id: param } = useLocalSearchParams<{ id: string }>();
  const id = param === 'new' ? undefined : Number(param);
  const { db } = useReady();
  const user = useUser();
  const [typed, setTyped] = useState<Partial<Form>>({});
  const [fromDrawer, setFromDrawer] = useState(false);
  const { data, error: loadError } = useLoad(useCallback(async () => {
    const [categories, expense] = await Promise.all([listExpenseCategories(db), id ? getExpense(db, id) : null]);
    if (id && !expense) throw new Error('This expense no longer exists.');
    return { categories, expense };
  }, [db, id]));
  const { busy, error, run } = useAction();
  if (!data) return <Screen><Message text={loadError} /></Screen>;

  const e = data.expense;
  const form: Form = {
    category: String(e?.category_id ?? ''), description: e?.description ?? '', amount: e ? String(e.amount) : '', date: e?.expense_date ?? dayFromToday(),
    notes: e?.notes ?? '', ...typed,
  };
  const set = (changes: Partial<Form>) => setTyped({ ...typed, ...changes });
  const save = () => run(async () => {
    await saveExpense(db, user, {
      categoryId: Number(form.category) || null, description: form.description, amount: parseNumber(form.amount, 'Amount', 999_999_999),
      date: form.date.trim(), notes: form.notes, fromDrawer,
    }, id);
    router.back();
  });
  const remove = () => confirm('Delete this expense?', 'Cash that was taken from the drawer is not put back. Use Till for that.', 'Delete', () => void run(async () => {
    if (id) await deleteExpense(db, user, id);
    router.back();
  }));
  return (
    <Screen>
      <Stack.Screen options={{ title: id ? 'Edit expense' : 'Add expense' }} />
      <Card>
        <Field label="What is it for?" required value={form.description} onChangeText={(description) => set({ description })} />
        <Field label="Amount" required value={form.amount} onChangeText={(amount) => set({ amount })} keyboardType="decimal-pad" />
        <Field label="Date" required placeholder="YYYY-MM-DD" value={form.date} onChangeText={(date) => set({ date })} />
        <Choice
          label="Category" value={form.category} onChange={(category) => set({ category })}
          options={[{ value: '', label: 'None' }, ...data.categories.map((c) => ({ value: String(c.id), label: c.name }))]}
        />
        <Field label="Notes (optional)" value={form.notes} onChangeText={(notes) => set({ notes })} />
        {id ? null : <Toggle label="Cash taken from the drawer" value={fromDrawer} onChange={setFromDrawer} />}
      </Card>
      {id ? null : <Row icon="pricetags-outline" title="Add or edit categories" onPress={() => router.push('/expenses/categories')} />}
      <Message text={error} />
      <Button title="Save" onPress={save} busy={busy} />
      {id ? <Button title="Delete expense" variant="danger" onPress={remove} disabled={busy} /> : null}
    </Screen>
  );
}
