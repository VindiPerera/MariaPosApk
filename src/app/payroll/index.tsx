import { router } from 'expo-router';
import { useCallback } from 'react';
import { formatMoney } from '@/services/money';
import { listRuns } from '@/services/payroll';
import { useReady } from '@/stores/app';
import { Message, Row, Screen } from '@/ui/components';
import { useLoad } from '@/ui/useLoad';

export default function PayrollScreen() {
  const { db, settings } = useReady();
  const { data, error } = useLoad(useCallback(() => listRuns(db), [db]));
  return (
    <Screen>
      <Row icon="people-outline" title="Employees" subtitle="Names, salaries and bank details" onPress={() => router.push('/payroll/employees')} />
      <Row icon="calendar-outline" title="Attendance" subtitle="Leave, half days, late days and overtime" onPress={() => router.push('/payroll/attendance')} />
      <Row icon="cash-outline" title="Salaries of this month" subtitle="Calculate, finalize and share payslips" onPress={() => router.push('/payroll/run')} />
      <Message text={error} />
      {data?.map((r) => (
        <Row
          key={r.id} icon="document-text-outline" title={`${r.period_month}  •  ${formatMoney(r.total_payout, settings)}`}
          subtitle={r.status === 'finalized' ? `Final since ${r.finalized_at?.slice(0, 10)}` : 'Draft'} onPress={() => router.push(`/payroll/run?month=${r.period_month}`)}
        />
      ))}
      <Message kind="info" text="Payroll is kept on this phone only. It is not sent to the cloud." />
    </Screen>
  );
}
