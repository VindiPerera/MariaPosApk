import { router } from 'expo-router';
import { useCallback, useState } from 'react';
import { listCreditBills, listDebtors, type CreditStatus } from '@/services/customers';
import { formatMoney } from '@/services/money';
import type { Table } from '@/services/reports';
import { PARTIAL_NOTE } from '@/services/salesLimit';
import { useReady, useUser } from '@/stores/app';
import { AmountRow } from '@/ui/AmountRow';
import { Card, Choice, Field, Message, Row } from '@/ui/components';
import { dayFromToday } from '@/ui/dates';
import { ListPage } from '@/ui/ListPage';
import { ShareTables } from '@/ui/ShareTables';
import { useLoad } from '@/ui/useLoad';
import { usePeriod } from '@/ui/usePeriod';

const VIEWS = [{ value: 'customers', label: 'Customers who owe' }, { value: 'bills', label: 'Credit bills' }] as const;
type View = (typeof VIEWS)[number]['value'];
const STATUSES: { value: CreditStatus; label: string }[] = [
  { value: 'all', label: 'All' }, { value: 'pending', label: 'Not paid' }, { value: 'partial', label: 'Partly paid' }, { value: 'paid', label: 'Paid' },
];
const statusLabel = (status: CreditStatus) => STATUSES.find((s) => s.value === status)!.label;

export default function CreditScreen() {
  const [view, setView] = useState<View>('customers');
  const switcher = <Choice label="Show" value={view} options={VIEWS} onChange={setView} />;
  return view === 'customers' ? <Debtors switcher={switcher} /> : <Bills switcher={switcher} />;
}

function Debtors({ switcher }: { switcher: React.ReactNode }) {
  const { db, settings } = useReady();
  const [search, setSearch] = useState('');
  const { data, error } = useLoad(useCallback(() => listDebtors(db, search), [db, search]), { live: true });
  return (
    <ListPage
      data={data} error={error} keyOf={(d) => d.id} empty={search ? 'Nothing found.' : 'Nobody owes you money.'}
      header={(
        <>
          {switcher}
          <Field label="Search name or phone" value={search} onChangeText={setSearch} autoCorrect={false} />
          {data?.length ? <Card title={`${data.length} customer(s)`}><AmountRow label="Owed to you" amount={data.reduce((sum, d) => sum + d.owed, 0)} strong /></Card> : null}
          {data?.length ? (
            <ShareTables
              title="Credit" period={dayFromToday()} load={async () => [{
                title: 'Customers who owe', columns: [{ label: 'Customer', kind: 'text' as const }, { label: 'Phone', kind: 'text' as const }, { label: 'Bills', kind: 'number' as const }, { label: 'Since', kind: 'text' as const }, { label: 'Owes', kind: 'money' as const }],
                rows: data.map((d) => [d.name, d.phone ?? '', d.bills, d.since.slice(0, 10), d.owed]), total: ['Total', '', null, '', data.reduce((sum, d) => sum + d.owed, 0)],
              }]}
            />
          ) : null}
        </>
      )}
      render={(d) => (
        <Row
          icon="person-outline" title={`${d.name}  •  ${formatMoney(d.owed, settings)}`} onPress={() => router.push(`/credit/${d.id}`)}
          subtitle={[d.phone, `${d.bills} bill(s)`, `since ${d.since.slice(0, 10)}`].filter(Boolean).join('  •  ')}
        />
      )}
    />
  );
}

const PAGE = 100;

/** Every credit bill, also those that are paid. */
function Bills({ switcher }: { switcher: React.ReactNode }) {
  const { db, settings } = useReady();
  const { salesLimit } = useUser();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<CreditStatus>('all');
  const [limit, setLimit] = useState(PAGE);
  const { from, to, valid, picker } = usePeriod('days30', () => setLimit(PAGE));
  const load = useCallback(
    async () => (valid ? listCreditBills(db, { search, status, from, to }, limit, salesLimit) : null), [db, search, status, from, to, valid, limit, salesLimit]);
  const { data, error } = useLoad(load, { live: true });
  const totals = data?.totals;
  const table = async (): Promise<Table[]> => {
    const all = await listCreditBills(db, { search, status, from, to }, 100_000, salesLimit);
    return [{
      title: 'Credit bills', note: salesLimit ? PARTIAL_NOTE : undefined,
      columns: [{ label: 'Bill', kind: 'text' }, { label: 'Date', kind: 'text' }, { label: 'Customer', kind: 'text' }, { label: 'Phone', kind: 'text' }, { label: 'Status', kind: 'text' },
        { label: 'Total', kind: 'money' }, { label: 'Paid', kind: 'money' }, { label: 'Owes', kind: 'money' }],
      rows: all.rows.map((b) => [b.invoice_number, b.created_at.slice(0, 10), b.customer, b.phone, statusLabel(b.status), b.total_amount, b.paid_amount, b.remaining]),
      total: ['Total', '', '', '', '', all.totals.total, all.totals.paid, all.totals.owed],
    }];
  };
  return (
    <ListPage
      data={data?.rows ?? null} error={error} keyOf={(b) => b.id} empty="No credit bills found." limit={limit} onMore={() => setLimit(limit + PAGE)}
      header={(
        <>
          {switcher}
          <Field label="Search name, phone or bill number" value={search} onChangeText={setSearch} autoCorrect={false} />
          <Choice label="Status" value={status} options={STATUSES} onChange={setStatus} />
          {picker}
          {salesLimit ? <Message kind="info" text={PARTIAL_NOTE} /> : null}
          {totals?.count ? (
            <>
              <Card title={`${totals.count} bill(s)`}>
                <AmountRow label="Total" amount={totals.total} />
                <AmountRow label="Paid" amount={totals.paid} />
                <AmountRow label="Still owed" amount={totals.owed} strong />
              </Card>
              <ShareTables title="Credit bills" period={from === to ? from : `${from} to ${to}`} load={table} />
            </>
          ) : null}
        </>
      )}
      render={(b) => (
        <Row
          icon="receipt-outline" title={`${b.customer}  •  ${formatMoney(b.remaining > 0 ? b.remaining : b.total_amount, settings)}`}
          subtitle={[b.invoice_number, b.created_at.slice(0, 10), statusLabel(b.status), b.remaining > 0 && b.paid_amount > 0 ? `of ${formatMoney(b.total_amount, settings)}` : ''].filter(Boolean).join('  •  ')}
          onPress={() => router.push(b.remaining > 0 && b.customer_id ? `/credit/${b.customer_id}` : `/billing/bill/${b.sale_id}?copy=1`)}
        />
      )}
    />
  );
}
