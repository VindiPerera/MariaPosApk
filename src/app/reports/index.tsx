import { router } from 'expo-router';
import { canSeeReport, REPORTS, type ReportKey } from '@/services/reports';
import { can } from '@/services/permissions';
import { useUser } from '@/stores/app';
import { Row, Screen } from '@/ui/components';

export default function ReportsScreen() {
  const user = useUser();
  return (
    <Screen>
      {(Object.keys(REPORTS) as ReportKey[]).filter((key) => canSeeReport(user, key)).map((key) => (
        <Row key={key} icon={REPORTS[key].icon} title={REPORTS[key].title} subtitle={REPORTS[key].subtitle} onPress={() => router.push(`/reports/${key}`)} />
      ))}
      <Row icon="swap-horizontal-outline" title="Shift papers" subtitle="Open and print one shift" onPress={() => router.push('/shifts')} />
      {can(user, 'can_manage_inventory') ? (
        <Row icon="business-outline" title="Supplier statements" subtitle="Open a supplier to see the statement" onPress={() => router.push('/suppliers')} />
      ) : null}
    </Screen>
  );
}
