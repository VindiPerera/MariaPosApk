import { useCallback, useState } from 'react';
import { addPromoCode, deletePromoCode, listPromoCodes, type PromoCode } from '@/services/loyalty';
import { formatMoney } from '@/services/money';
import { parseNumber } from '@/services/numbers';
import { useReady, useUser } from '@/stores/app';
import { Button, Card, Choice, Field, Message, Row, Screen, Toggle, useAction } from '@/ui/components';
import { confirm } from '@/ui/confirm';
import { useLoad } from '@/ui/useLoad';
import { useSettingsForm } from '@/ui/useSettingsForm';

const KEYS = ['loyalty_enabled', 'loyalty_earn_rate', 'loyalty_redeem_rate'] as const;
const TYPES = [{ value: 'pct', label: 'Percent (%)' }, { value: 'flat', label: 'Fixed amount' }] as const;
const EMPTY = { code: '', type: 'pct' as PromoCode['discount_type'], value: '', limit: '', from: '', to: '' };

export default function LoyaltySettings() {
  const { db, settings } = useReady();
  const user = useUser();
  const { values, set, bind, save, busy, error } = useSettingsForm(KEYS);
  const [form, setForm] = useState(EMPTY);
  const { data, error: loadError, reload } = useLoad(useCallback(() => listPromoCodes(db), [db]));
  const promo = useAction();
  const text = (key: 'code' | 'value' | 'limit' | 'from' | 'to') => ({ value: form[key], onChangeText: (value: string) => setForm({ ...form, [key]: value }) });

  const add = () => promo.run(async () => {
    await addPromoCode(db, user, {
      code: form.code, discount_type: form.type, discount_value: parseNumber(form.value, 'Discount'),
      usage_limit: parseNumber(form.limit, 'Limit'), valid_from: form.from.trim(), valid_to: form.to.trim(),
    });
    setForm(EMPTY);
    reload();
  });
  const remove = (p: PromoCode) => confirm(`Delete ${p.code}?`, 'Bills that used it do not change.', 'Delete', () => void promo.run(async () => {
    await deletePromoCode(db, user, p.id);
    reload();
  }));

  return (
    <Screen>
      <Card title="Loyalty points">
        <Toggle label="Give points to customers" value={values.loyalty_enabled === '1'} onChange={(on) => set('loyalty_enabled', on ? '1' : '0')} />
        {values.loyalty_enabled === '1' ? (
          <>
            <Field label={`Points earned for each ${settings.currency_symbol} 1`} required hint="Credit sales earn no points" keyboardType="decimal-pad" {...bind('loyalty_earn_rate')} />
            <Field label={`Points needed for a discount of ${settings.currency_symbol} 1`} required keyboardType="decimal-pad" {...bind('loyalty_redeem_rate')} />
          </>
        ) : null}
        <Message text={error} />
        <Button title="Save points settings" onPress={save} busy={busy} />
      </Card>
      <Card title="Add a promo code">
        <Field label="Code" required autoCapitalize="characters" autoCorrect={false} {...text('code')} />
        <Choice label="Discount" value={form.type} options={TYPES} onChange={(type) => setForm({ ...form, type })} />
        <Field label={form.type === 'pct' ? 'Percent' : 'Amount'} required keyboardType="decimal-pad" {...text('value')} />
        <Field label="How many times it can be used" hint="Leave empty for no limit" keyboardType="number-pad" {...text('limit')} />
        <Field label="First day (optional)" placeholder="YYYY-MM-DD" {...text('from')} />
        <Field label="Last day (optional)" placeholder="YYYY-MM-DD" {...text('to')} />
        <Message text={promo.error} />
        <Button title="Add code" onPress={add} busy={promo.busy} />
      </Card>
      <Message text={loadError} />
      {data?.map((p) => (
        <Row
          key={p.id} icon="pricetag-outline" title={`${p.code}  •  ${p.discount_type === 'pct' ? `${p.discount_value}%` : formatMoney(p.discount_value, settings)}`}
          subtitle={[`Used ${p.usage_count}${p.usage_limit ? ` of ${p.usage_limit}` : ''}`, p.valid_from && `from ${p.valid_from}`, p.valid_to && `to ${p.valid_to}`, 'Tap to delete'].filter(Boolean).join('  •  ')}
          onPress={() => remove(p)}
        />
      ))}
    </Screen>
  );
}
