import type { SettleMethod } from '@/services/settlement';
import { SETTLE_METHODS } from '@/services/settlement';
import { parseNumber } from '@/services/numbers';
import type { SupplierPayment } from '@/services/suppliers';
import { Choice, Field, Toggle } from './components';

export interface PaymentForm { amount: string; method: SettleMethod; chequeDate: string; notes: string; fromDrawer: boolean }
export const EMPTY_PAYMENT: PaymentForm = { amount: '', method: 'cash', chequeDate: '', notes: '', fromDrawer: false };
export const toPayment = (form: PaymentForm): SupplierPayment => ({
  ...form, amount: parseNumber(form.amount, 'Amount', 999_999_999), chequeDate: form.chequeDate.trim(),
});

export function SupplierPaymentFields({ value, onChange, amountLabel, hint, amountRequired }: {
  value: PaymentForm; onChange: (value: PaymentForm) => void; amountLabel: string; hint?: string; amountRequired?: boolean;
}) {
  return (
    <>
      <Field label={amountLabel} required={amountRequired} hint={hint} value={value.amount} onChangeText={(amount) => onChange({ ...value, amount })} keyboardType="decimal-pad" />
      <Choice label="Paid by" value={value.method} options={SETTLE_METHODS} onChange={(method) => onChange({ ...value, method })} />
      {value.method === 'cash' ? (
        <Toggle label="Cash taken from the drawer" value={value.fromDrawer} onChange={(fromDrawer) => onChange({ ...value, fromDrawer })} />
      ) : null}
      {value.method === 'cheque' ? (
        <Field label="Cheque date" required placeholder="YYYY-MM-DD" value={value.chequeDate} onChangeText={(chequeDate) => onChange({ ...value, chequeDate })} />
      ) : null}
      <Field label="Payment note (optional)" value={value.notes} onChangeText={(notes) => onChange({ ...value, notes })} />
    </>
  );
}
