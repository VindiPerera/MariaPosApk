import { useCallback, useState } from 'react';
import { formatMoney } from '@/services/money';
import { formatQuantity } from '@/services/numbers';
import { getStoreReport, listTransferItems, listTransfers, type Transfer } from '@/services/store';
import { useReady } from '@/stores/app';
import { AmountRow } from '@/ui/AmountRow';
import { Body, Card, Row } from '@/ui/components';
import { ListPage } from '@/ui/ListPage';
import { ShareTables } from '@/ui/ShareTables';
import { Sheet } from '@/ui/Sheet';
import { useLoad } from '@/ui/useLoad';
import { usePeriod } from '@/ui/usePeriod';

export default function StoreHistoryScreen() {
  const { db, settings } = useReady();
  const [open, setOpen] = useState<Transfer | null>(null);
  const { from, to, valid, picker } = usePeriod('days30');
  const { data, error } = useLoad(useCallback(
    async () => (valid ? { transfers: await listTransfers(db, from, to), report: await getStoreReport(db, from, to) } : null), [db, from, to, valid]));
  return (
    <>
      <ListPage
        data={data?.transfers ?? null} error={error} keyOf={(t) => t.id} empty="No transfers in these days."
        header={(
          <>
            {picker}
            {data ? <Card title="Quantities">{data.report[0].rows.map(([label, value]) => <Body key={String(label)}>{label}: {formatQuantity(Number(value))}</Body>)}</Card> : null}
            {data?.report[1].rows.length ? <ShareTables title="Store report" period={from === to ? from : `${from} to ${to}`} load={() => getStoreReport(db, from, to)} /> : null}
          </>
        )}
        render={(t) => (
          <Row
            icon="arrow-forward-outline" title={`${t.transfer_number}  •  ${formatQuantity(t.quantity)}`} onPress={() => setOpen(t)}
            subtitle={[t.created_at.slice(0, 16), `${t.products} product(s)`, formatMoney(t.value, settings), t.by, t.notes].filter(Boolean).join('  •  ')}
          />
        )}
      />
      {open ? <TransferSheet transfer={open} onClose={() => setOpen(null)} /> : null}
    </>
  );
}

function TransferSheet({ transfer, onClose }: { transfer: Transfer; onClose: () => void }) {
  const { db } = useReady();
  const { data } = useLoad(useCallback(() => listTransferItems(db, transfer.id), [db, transfer.id]));
  return (
    <Sheet title={transfer.transfer_number} onClose={onClose} closeTitle="Close">
      {data?.map((i, n) => <AmountRow key={n} label={`${formatQuantity(i.quantity)} x ${i.name}`} amount={i.quantity * i.cost} />)}
      <AmountRow label="At cost" amount={transfer.value} strong />
    </Sheet>
  );
}
