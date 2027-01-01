import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useCallback } from 'react';
import { deleteEntry, ENTRY_TYPES, getAccount, getPassbook, type PassbookRow } from '@/services/bank';
import { formatMoney } from '@/services/money';
import { PARTIAL_NOTE } from '@/services/salesLimit';
import { useReady, useUser } from '@/stores/app';
import { AmountRow } from '@/ui/AmountRow';
import { Button, Card, Message, Row, useAction } from '@/ui/components';
import { confirm } from '@/ui/confirm';
import { ListPage } from '@/ui/ListPage';
import { ShareTables } from '@/ui/ShareTables';
import { LimitNotice } from '@/ui/LimitNotice';
import { useLoad } from '@/ui/useLoad';
import { usePeriod } from '@/ui/usePeriod';

const LIMIT = 500;

export default function AccountScreen() {
  const id = Number(useLocalSearchParams<{ id: string }>().id);
  const { db, settings } = useReady();
  const user = useUser();
  const { from, to, valid, picker } = usePeriod('days30');
  const { data, error, reload } = useLoad(useCallback(async () => {
    const account = await getAccount(db, id, user.salesLimit);
    if (!account) throw new Error('This account no longer exists.');
    return { account, book: valid ? await getPassbook(db, id, from, to, LIMIT, user.salesLimit) : null };
  }, [db, id, from, to, valid, user.salesLimit]), { live: true });
  const removal = useAction();
  const open = (row: PassbookRow) => {
    if (row.source === 'manual') router.push(`/bank/entry/${row.id}?account=${id}`);
    else if (row.source === 'transfer') {
      confirm('Delete this transfer?', 'It is removed from both accounts.', 'Delete', () => void removal.run(async () => { await deleteEntry(db, user, row.id); reload(); }));
    } else if (row.source === 'cheque') router.push('/bank/cheques');
  };
  const book = data?.book;
  return (
    <>
      <Stack.Screen options={{ title: data?.account.name ?? 'Account' }} />
      <ListPage
        data={book?.rows ?? null} error={error} keyOf={(r) => r.id} empty="No entries in these days."
        header={(
          <>
            {data ? <Card><AmountRow label="Balance now" amount={data.account.balance} strong /></Card> : null}
            {data?.account.is_active ? <Button title="Add entry" onPress={() => router.push(`/bank/entry/new?account=${id}`)} /> : null}
            <Row icon="create-outline" title="Account details" onPress={() => router.push(`/bank/account/${id}`)} />
            {picker}
            <LimitNotice />
            {book ? (
              <Card>
                <AmountRow label="At the start" amount={book.opening} />
                <AmountRow label="Money in" amount={book.money_in} />
                <AmountRow label="Money out" amount={-book.money_out} />
                <AmountRow label="At the end" amount={book.closing} strong />
              </Card>
            ) : null}
            {book && book.rows.length >= LIMIT ? <Message kind="info" text={`Showing the last ${LIMIT} entries. Choose fewer days to see the rest.`} /> : null}
            {book?.rows.length ? (
              <ShareTables
                title={data?.account.name ?? 'Account'} period={`${from} to ${to}`} load={async () => {
                  const all = await getPassbook(db, id, from, to, 20_000, user.salesLimit);
                  return [{
                    title: 'Passbook', note: user.salesLimit ? PARTIAL_NOTE : undefined, columns: [{ label: 'Date', kind: 'text' as const }, { label: 'Entry', kind: 'text' as const }, { label: 'Details', kind: 'text' as const }, { label: 'In', kind: 'money' as const }, { label: 'Out', kind: 'money' as const }, { label: 'Balance', kind: 'money' as const }],
                    rows: all.rows.map((r) => [r.entry_date.slice(0, 16), ENTRY_TYPES[r.entry_type]?.label ?? r.entry_type, [r.description, r.reference].filter(Boolean).join(' '),
                      r.direction === 'credit' ? r.amount : null, r.direction === 'credit' ? null : r.amount, r.balance]),
                    total: ['At the end', '', '', all.money_in, all.money_out, all.closing],
                  }];
                }}
              />
            ) : null}
            <Message text={removal.error} />
          </>
        )}
        render={(r) => (
          <Row
            icon={r.direction === 'credit' ? 'arrow-down-circle-outline' : 'arrow-up-circle-outline'} onPress={() => open(r)}
            title={`${r.direction === 'credit' ? '+' : '−'} ${formatMoney(r.amount, settings)}  •  ${ENTRY_TYPES[r.entry_type]?.label ?? r.entry_type}`}
            subtitle={`${[r.entry_date.slice(0, 16), r.description, r.reference, r.user].filter(Boolean).join('  •  ')}\nBalance: ${formatMoney(r.balance, settings)}`}
          />
        )}
      />
    </>
  );
}
