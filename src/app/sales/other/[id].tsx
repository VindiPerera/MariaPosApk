import { useLocalSearchParams } from 'expo-router';
import { useCallback } from 'react';
import { formatMoney } from '@/services/money';
import { formatQuantity } from '@/services/numbers';
import { getOtherSale, paymentLabel } from '@/services/sales';
import { useReady } from '@/stores/app';
import { AmountRow } from '@/ui/AmountRow';
import { Body, Card, Message, Screen } from '@/ui/components';
import { useLoad } from '@/ui/useLoad';

/** A sale made on another device. It can only be looked at. */
export default function OtherSaleScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { db, settings } = useReady();
  const { data, error } = useLoad(useCallback(async () => ({ sale: await getOtherSale(db, id) }), [db, id]));
  const sale = data?.sale;
  if (!sale) return <Screen><Message text={data ? 'This bill does not exist.' : error} /></Screen>;
  const refund = sale.total_amount < 0;
  return (
    <Screen>
      <Card title={`${refund ? 'Refund: ' : ''}${formatMoney(Math.abs(sale.total_amount), settings)}`}>
        <Body>{sale.invoice_number}  •  {sale.sale_date}</Body>
        <Body>{[paymentLabel(sale.payment_method), sale.customer_name, sale.customer_phone, sale.cashier].filter(Boolean).join('  •  ')}</Body>
      </Card>
      <Card title="Items">
        {sale.items.length ? sale.items.map((i, n) => (
          <Body key={n}>{formatQuantity(Math.abs(i.quantity))} x {i.product_name}  •  {formatMoney(Math.abs(i.quantity * i.unit_price), settings)}</Body>
        )) : <Body>The items are not in the cloud yet.</Body>}
      </Card>
      {sale.discount_amount || sale.tax_amount || sale.owed ? (
        <Card title="Details">
          {sale.discount_amount ? <AmountRow label="Discount" amount={sale.discount_amount} /> : null}
          {sale.tax_amount ? <AmountRow label="Tax" amount={Math.abs(sale.tax_amount)} /> : null}
          {sale.owed ? <AmountRow label="Still owed" amount={sale.owed} strong /> : null}
        </Card>
      ) : null}
      <Message kind="info" text="Made on another device. To return items or print the bill, use that device." />
    </Screen>
  );
}
