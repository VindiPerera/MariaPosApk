import { useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { formatMoney } from '@/services/money';
import { parseNumber } from '@/services/numbers';
import { calculateSalaries, getSalaries, isMonth, netPay, salaryTable, saveSalaries, thisMonth, type SalaryItem } from '@/services/payroll';
import { payslipHtml } from '@/services/payslip';
import { toMoney } from '@/services/settlement';
import { useReady, useUser } from '@/stores/app';
import { AmountRow } from '@/ui/AmountRow';
import { Body, Button, Card, Field, Message, Screen, Toggle, useAction } from '@/ui/components';
import { confirm } from '@/ui/confirm';
import { dayFromToday } from '@/ui/dates';
import { MonthPicker } from '@/ui/MonthPicker';
import { printHtml, shareA4 } from '@/ui/print';
import { ShareTables } from '@/ui/ShareTables';
import { Sheet } from '@/ui/Sheet';
import { useLoad } from '@/ui/useLoad';

export default function SalariesScreen() {
  const params = useLocalSearchParams<{ month?: string }>();
  const { db, settings } = useReady();
  const actor = useUser();
  const [month, setMonth] = useState(params.month && isMonth(params.month) ? params.month : thisMonth(dayFromToday()));
  /** Changes that are not saved yet. */
  const [edited, setEdited] = useState<SalaryItem[] | null>(null);
  const [adjusting, setAdjusting] = useState<SalaryItem | null>(null);
  const { busy, error, run } = useAction();
  const { data, error: loadError, reload } = useLoad(useCallback(async () => ({ month, ...(await getSalaries(db, month)) }), [db, month]));
  // While another month loads, the old one must not be shown or saved under the new name
  const shown = data?.month === month ? data : null;
  const items = edited ?? shown?.items ?? [];
  const final = shown?.run?.status === 'finalized';
  const total = toMoney(items.reduce((sum, i) => sum + i.net_pay, 0));
  const changeMonth = (next: string) => {
    const go = () => { setEdited(null); setMonth(next); };
    if (edited) confirm('Leave without saving?', `The changes to ${month} are lost.`, 'Leave', go); else go();
  };
  const store = async (finalize: boolean) => { await saveSalaries(db, actor, month, items, finalize); setEdited(null); reload(); };
  const finalize = () => confirm(`Finalize ${month}?`, `${items.length} employee(s), ${formatMoney(total, settings)} in all. This cannot be changed afterwards.`, 'Finalize', () => void run(() => store(true)));
  return (
    <Screen>
      <MonthPicker month={month} onChange={changeMonth} />
      <Message text={loadError} />
      {shown ? (
        <Card title={final ? `Final since ${shown.run!.finalized_at?.slice(0, 10)}` : edited || !shown.run ? 'Not saved yet' : 'Draft'}>
          <AmountRow label={`${items.length} employee(s)`} amount={total} strong />
        </Card>
      ) : null}
      {shown && !items.length ? <Message kind="info" text="Add employees first." /> : null}
      {items.map((i) => (
        <Card key={i.employee_id} title={`${i.full_name} (${i.employee_code})`}>
          <AmountRow label="Basic salary" amount={i.basic_salary} />
          {i.allowances ? <AmountRow label="Allowances" amount={i.allowances} /> : null}
          {i.ot_pay ? <AmountRow label="Overtime" amount={i.ot_pay} /> : null}
          {i.attendance_deduction ? <AmountRow label="Leave and half days" amount={-i.attendance_deduction} /> : null}
          {i.manual_deduction ? <AmountRow label={i.deduction_notes || 'Other deduction'} amount={-i.manual_deduction} /> : null}
          <AmountRow label={i.manual_override_amount === null ? 'Net pay' : 'Net pay, entered by hand'} amount={i.net_pay} strong />
          <Body>{i.calculation_notes}</Body>
          {final ? <Button title="Share payslip" variant="secondary" disabled={busy} onPress={() => run(() => shareA4(payslipHtml([i], month, settings)))} />
            : <Button title="Adjust" variant="secondary" onPress={() => setAdjusting(i)} />}
        </Card>
      ))}
      <Message text={error} />
      {shown && items.length && !final ? (
        <>
          <Button title="Calculate again from attendance" variant="secondary" disabled={busy} onPress={() => run(async () => setEdited(await calculateSalaries(db, month, items)))} />
          <Button title="Save draft" variant="secondary" disabled={busy} onPress={() => run(() => store(false))} />
          <Button title="Finalize" onPress={finalize} busy={busy} />
        </>
      ) : null}
      {final ? <Button title="Print all payslips" onPress={() => run(async () => { await printHtml(payslipHtml(items, month, settings)); })} busy={busy} /> : null}
      {shown && items.length ? <ShareTables title="Salaries" period={month} load={async () => salaryTable(items)} /> : null}
      {adjusting ? (
        <AdjustSheet
          item={adjusting} onClose={() => setAdjusting(null)}
          onSave={(item) => { setEdited(items.map((i) => (i.employee_id === item.employee_id ? item : i))); setAdjusting(null); }}
        />
      ) : null}
    </Screen>
  );
}

function AdjustSheet({ item, onSave, onClose }: { item: SalaryItem; onSave: (item: SalaryItem) => void; onClose: () => void }) {
  const [deduction, setDeduction] = useState(item.manual_deduction ? String(item.manual_deduction) : '');
  const [note, setNote] = useState(item.deduction_notes);
  const [byHand, setByHand] = useState(item.manual_override_amount !== null);
  const [net, setNet] = useState(String(item.manual_override_amount ?? ''));
  const { error, run } = useAction();
  const save = () => run(async () => {
    if (byHand && !net.trim()) throw new Error('Enter the net pay.');
    const changed = {
      ...item, manual_deduction: parseNumber(deduction, 'Deduction', 99_999_999), deduction_notes: note.trim(),
      manual_override_amount: byHand ? parseNumber(net, 'Net pay', 99_999_999) : null,
    };
    onSave({ ...changed, net_pay: netPay(changed) });
  });
  return (
    <Sheet title={item.full_name} onClose={onClose}>
      <Field label="Deduction (loan, advance or other)" value={deduction} onChangeText={setDeduction} keyboardType="decimal-pad" />
      <Field label="What for" value={note} onChangeText={setNote} />
      <Toggle label="Enter the net pay by hand" value={byHand} onChange={setByHand} />
      {byHand ? <Field label="Net pay" required value={net} onChangeText={setNet} keyboardType="decimal-pad" /> : null}
      <Message text={error} />
      <Button title="Use this" onPress={save} />
    </Sheet>
  );
}
