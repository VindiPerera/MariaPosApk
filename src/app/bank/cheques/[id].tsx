import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { listAccounts } from '@/services/bank';
import { CHEQUE_STATUS, chequeSource, deleteCheque, getCheque, listChequeEvents, passCheque, returnCheque, undoCheque } from '@/services/cheques';
import { formatMoney } from '@/services/money';
import { useReady, useUser } from '@/stores/app';
import { Body, Button, Card, Choice, Field, Message, Row, Screen, useAction } from '@/ui/components';
import { confirm } from '@/ui/confirm';
import { dayFromToday } from '@/ui/dates';
import { Sheet } from '@/ui/Sheet';
import { useLoad } from '@/ui/useLoad';

const ACTIONS: Record<string, string> = {
  registered: 'Added', edited: 'Details changed', cleared: 'Passed', bounced: 'Returned unpaid', cancelled: 'Cancelled', undone: 'Put back to waiting',
  marked_in_suppliers: 'Marked on the supplier page', deleted: 'Deleted',
};

export default function ChequeScreen() {
  const id = Number(useLocalSearchParams<{ id: string }>().id);
  const { db, settings } = useReady();
  const user = useUser();
  const [chosen, setChosen] = useState('');
  const [day, setDay] = useState(dayFromToday());
  const [returning, setReturning] = useState(false);
  const { data, error: loadError, reload } = useLoad(useCallback(async () => {
    const cheque = await getCheque(db, id);
    if (!cheque) throw new Error('This cheque no longer exists.');
    const [accounts, events] = await Promise.all([listAccounts(db, true, user.salesLimit), listChequeEvents(db, cheque.uuid)]);
    return { cheque, accounts, events };
  }, [db, id, user.salesLimit]));
  const { busy, error, run } = useAction();
  if (!data) return <Screen><Message text={loadError} /></Screen>;

  const { cheque, accounts, events } = data;
  const received = cheque.direction === 'received';
  // Cheques nearly always go through a bank account, so the first one is suggested
  const account = chosen || String((accounts.find((a) => a.account_type === 'bank') ?? accounts[0])?.id ?? '');
  const then = (work: () => Promise<void>) => () => void run(async () => { await work(); reload(); });
  return (
    <Screen>
      <Card title={`${received ? 'From' : 'To'} ${cheque.party || 'unknown'}: ${formatMoney(cheque.amount, settings)}`}>
        <Body>{[`Date ${cheque.cheque_date}`, cheque.cheque_no && `No ${cheque.cheque_no}`, cheque.bank_name].filter(Boolean).join('  •  ')}</Body>
        <Body>{[CHEQUE_STATUS[cheque.status], cheque.settled_date, cheque.account_name].filter(Boolean).join('  •  ')}</Body>
        <Body>{[chequeSource(cheque.source_type), cheque.notes].filter(Boolean).join('  •  ')}</Body>
      </Card>
      {cheque.status === 'pending' ? (
        <>
          <Row icon="create-outline" title="Edit details" onPress={() => router.push(`/bank/cheques/edit?id=${id}`)} />
          <Card title={received ? 'The cheque passed' : 'The bank paid it'}>
            <Choice label={received ? 'Money goes into' : 'Money comes out of'} value={account} onChange={setChosen} options={accounts.map((a) => ({ value: String(a.id), label: a.name }))} />
            <Field label="Date" required placeholder="YYYY-MM-DD" value={day} onChangeText={setDay} />
            <Message text={error} />
            <Button title="Mark as passed" busy={busy} onPress={then(() => passCheque(db, user, id, Number(account), day.trim()))} />
          </Card>
          <Button title={received ? 'Returned unpaid' : 'Cancel this cheque'} variant="danger" onPress={() => setReturning(true)} disabled={busy} />
          {cheque.source_type === 'manual' ? (
            <Button
              title="Delete" variant="danger" disabled={busy}
              onPress={() => confirm('Delete this cheque?', '', 'Delete', () => void run(async () => { await deleteCheque(db, user, id); router.back(); }))}
            />
          ) : null}
        </>
      ) : (
        <>
          <Message text={error} />
          <Button
            title="Undo" variant="secondary" busy={busy}
            onPress={() => confirm('Put this cheque back to waiting?', cheque.entry_uuid ? 'Its entry in the account is removed.' : '', 'Undo', then(() => undoCheque(db, user, id)))}
          />
        </>
      )}
      <Card title="History">
        {events.map((e) => (
          <Body key={e.id}>{ACTIONS[e.action] ?? e.action}{e.account_name ? `: ${e.account_name}` : ''}{'\n'}{[e.event_at, e.user_name, e.note].filter(Boolean).join('  •  ')}</Body>
        ))}
      </Card>
      {returning ? (
        <ReturnSheet
          received={received} onClose={() => setReturning(false)}
          onSave={async (reason) => { await returnCheque(db, user, id, reason); setReturning(false); reload(); }}
        />
      ) : null}
    </Screen>
  );
}

function ReturnSheet({ received, onSave, onClose }: { received: boolean; onSave: (reason: string) => Promise<void>; onClose: () => void }) {
  const [reason, setReason] = useState('');
  const { busy, error, run } = useAction();
  return (
    <Sheet title={received ? 'Cheque returned unpaid?' : 'Cancel this cheque?'} onClose={onClose}>
      <Body>No money moves. The bill or payment it was for still counts as paid, so {received ? 'ask the customer' : 'pay the supplier'} for it separately.</Body>
      <Field label="Reason" required value={reason} onChangeText={setReason} />
      <Message text={error} />
      <Button title="Save" variant="danger" busy={busy} onPress={() => run(() => onSave(reason))} />
    </Sheet>
  );
}
