import { shiftRows } from '@/services/receipt';
import type { ShiftSummary } from '@/services/shifts';
import { AmountRow } from './AmountRow';
import { Body, Card } from './components';

export const ShiftReport = ({ shift }: { shift: ShiftSummary }) => (
  <Card title={shift.cashier}>
    <Body>{shift.start_time}{shift.end_time ? ` to ${shift.end_time}` : ', still open'}  •  {shift.bills} bill(s)</Body>
    {shiftRows(shift).map((r) => <AmountRow key={r.label} {...r} />)}
    {shift.notes ? <Body>{shift.notes}</Body> : null}
  </Card>
);
