import { router } from 'expo-router';
import { useCallback } from 'react';
import { formatMoney } from '@/services/money';
import { listEmployees } from '@/services/payroll';
import { useReady } from '@/stores/app';
import { Button, Row } from '@/ui/components';
import { ListPage } from '@/ui/ListPage';
import { useLoad } from '@/ui/useLoad';

export default function EmployeesScreen() {
  const { db, settings } = useReady();
  const { data, error } = useLoad(useCallback(() => listEmployees(db), [db]));
  return (
    <ListPage
      data={data} error={error} keyOf={(e) => e.id} empty="No employees yet."
      header={<Button title="Add employee" onPress={() => router.push('/payroll/employees/new')} />}
      render={(e) => (
        <Row
          icon="person-outline" title={e.full_name} onPress={() => router.push(`/payroll/employees/${e.id}`)}
          subtitle={[e.employee_code, e.designation, e.department, formatMoney(e.basic_salary + e.allowances, settings), !e.is_active && 'Turned off'].filter(Boolean).join('  •  ')}
        />
      )}
    />
  );
}
