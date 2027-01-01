import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { parseNumber } from '@/services/numbers';
import { getEmployee, saveEmployee, setEmployeeActive } from '@/services/payroll';
import { useReady, useUser } from '@/stores/app';
import { Button, Card, Field, Message, Screen, useAction } from '@/ui/components';
import { useLoad } from '@/ui/useLoad';

const EMPTY = {
  employee_code: '', full_name: '', contact_number: '', department: '', designation: '', date_of_joining: '', basic_salary: '', allowances: '',
  bank_name: '', bank_account_number: '', bank_account_name: '', notes: '',
};
type Form = typeof EMPTY;

export default function EmployeeScreen() {
  const { id: param } = useLocalSearchParams<{ id: string }>();
  const id = param === 'new' ? undefined : Number(param);
  const { db } = useReady();
  const actor = useUser();
  const [typed, setTyped] = useState<Partial<Form>>({});
  const { busy, error, run } = useAction();
  const { data, error: loadError } = useLoad(useCallback(async () => {
    const employee = id ? await getEmployee(db, id) : null;
    if (id && !employee) throw new Error('This employee no longer exists.');
    return { employee };
  }, [db, id]));
  if (!data) return <Screen><Message text={loadError} /></Screen>;
  const { employee } = data;
  const show = (value?: number) => (value ? String(value) : '');
  const form: Form = { ...EMPTY, ...employee, basic_salary: show(employee?.basic_salary), allowances: show(employee?.allowances), ...typed };
  const text = (key: keyof Form) => ({ value: form[key], onChangeText: (value: string) => setTyped({ ...typed, [key]: value }) });
  const save = () => run(async () => {
    await saveEmployee(db, actor, {
      ...form, basic_salary: parseNumber(form.basic_salary, 'Basic salary', 99_999_999), allowances: parseNumber(form.allowances, 'Allowances', 99_999_999),
    }, id);
    router.back();
  });
  const toggle = () => run(async () => { if (id && employee) await setEmployeeActive(db, actor, id, !employee.is_active); router.back(); });
  return (
    <Screen>
      <Stack.Screen options={{ title: id ? 'Edit employee' : 'Add employee' }} />
      <Card>
        <Field label="Employee code" required autoCapitalize="characters" autoCorrect={false} {...text('employee_code')} />
        <Field label="Full name" required {...text('full_name')} />
        <Field label="Phone" keyboardType="phone-pad" {...text('contact_number')} />
        <Field label="Department" {...text('department')} />
        <Field label="Designation" {...text('designation')} />
        <Field label="Joined on" placeholder="YYYY-MM-DD" keyboardType="numbers-and-punctuation" {...text('date_of_joining')} />
      </Card>
      <Card title="Salary of a month">
        <Field label="Basic salary" keyboardType="decimal-pad" {...text('basic_salary')} />
        <Field label="Allowances" hint="Not reduced for leave" keyboardType="decimal-pad" {...text('allowances')} />
      </Card>
      <Card title="Bank">
        <Field label="Bank" {...text('bank_name')} />
        <Field label="Account number" keyboardType="number-pad" {...text('bank_account_number')} />
        <Field label="Name on the account" {...text('bank_account_name')} />
      </Card>
      <Card><Field label="Notes" multiline {...text('notes')} /></Card>
      <Message text={error} />
      <Button title="Save" onPress={save} busy={busy} />
      {employee ? <Button title={employee.is_active ? 'Turn off (has left)' : 'Turn on again'} variant={employee.is_active ? 'danger' : 'secondary'} onPress={toggle} disabled={busy} /> : null}
    </Screen>
  );
}
