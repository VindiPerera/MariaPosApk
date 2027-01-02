import { router } from 'expo-router';
import { useCallback, useState } from 'react';
import { saveSettings } from '@/services/settings';
import { countWaitingSms, sendTestSms } from '@/services/sms';
import { BILL_FIELDS, BILL_SMS, hasOwnSms, PAYMENT_FIELDS, PAYMENT_SMS } from '@/services/smsMessages';
import { useApp, useReady, useUser } from '@/stores/app';
import { Body, Button, Card, Field, Message, Screen, Toggle, useAction } from '@/ui/components';
import { useLoad } from '@/ui/useLoad';
import { useSettingsForm } from '@/ui/useSettingsForm';

const KEYS = ['sms_api_user_id', 'sms_api_key', 'sms_sender_id', 'sms_bill_enabled', 'sms_credit_payment_enabled', 'sms_tpl_bill', 'sms_tpl_credit_payment'] as const;
const names = (fields: readonly string[]) => `You can use: ${fields.map((f) => `{${f}}`).join(' ')}`;

export default function SmsSettings() {
  const { db, settings } = useReady();
  const user = useUser();
  const reload = useApp((s) => s.reload);
  const { values, set, bind, busy, error, save } = useSettingsForm(KEYS);
  const { data: waiting } = useLoad(useCallback(() => countWaitingSms(db), [db]));
  const [phone, setPhone] = useState('');
  const [sent, setSent] = useState(false);
  const testing = useAction();
  const own = hasOwnSms(values);
  const half = !own && !!(values.sms_api_user_id || values.sms_api_key);
  const toggle = (key: 'sms_bill_enabled' | 'sms_credit_payment_enabled') => ({ value: values[key] === '1', onChange: (on: boolean) => set(key, on ? '1' : '0') });
  const test = () => testing.run(async () => {
    setSent(false);
    await saveSettings(db, user, values);
    await reload();
    await sendTestSms(db, user, { ...settings, ...values }, phone);
    setSent(true);
  });

  return (
    <Screen>
      <Card title="Who sends the SMS">
        <Body>
          {own ? 'Your own SMSLenz account. It pays for the messages.'
            : settings.sms_enabled === '1' ? `Your MariaPoS cloud account, with ${settings.sms_credits_remaining} SMS left. Fill in your own SMSLenz account to use that instead.`
              : 'Nobody yet. Fill in your own SMSLenz account (smslenz.lk), or ask your MariaPoS provider to turn on SMS.'}
        </Body>
        <Field label="SMSLenz user ID" autoCapitalize="none" autoCorrect={false} {...bind('sms_api_user_id')} />
        <Field label="SMSLenz API key" secureTextEntry autoCapitalize="none" autoCorrect={false} {...bind('sms_api_key')} />
        <Field label="Sender ID" hint="The name SMSLenz approved for you" autoCapitalize="none" autoCorrect={false} {...bind('sms_sender_id')} />
        <Message text={half ? 'Fill in both the user ID and the API key.' : ''} />
        {waiting ? <Message kind="info" text={`${waiting} SMS waiting. They are tried again every minute, for 3 days.`} /> : null}
      </Card>
      {own ? (
        <Card title="Test">
          <Field label="Phone" value={phone} onChangeText={setPhone} keyboardType="phone-pad" />
          <Message text={testing.error} />
          {sent ? <Message kind="info" text="The test SMS was sent." /> : null}
          <Button title="Save and send a test SMS" variant="secondary" busy={testing.busy} disabled={!phone.trim() || busy} onPress={test} />
        </Card>
      ) : null}
      <Card title="Bill">
        <Toggle label="Send the bill to customers with a phone number" {...toggle('sms_bill_enabled')} />
        {values.sms_bill_enabled !== '1' ? null : own ? (
          <>
            <Field label="Bill message" multiline hint={names(BILL_FIELDS)} {...bind('sms_tpl_bill')} />
            <Button title="Use the standard bill message" variant="secondary" onPress={() => set('sms_tpl_bill', BILL_SMS)} />
          </>
        ) : <Body>The cloud sends its own text when the bill is synced. With your own account you can change the text here.</Body>}
      </Card>
      <Card title="Payment on credit">
        <Toggle label="Send an SMS when a customer pays on credit" {...toggle('sms_credit_payment_enabled')} />
        {values.sms_credit_payment_enabled === '1' ? (
          <>
            <Field label="Payment message" multiline hint={names(PAYMENT_FIELDS)} {...bind('sms_tpl_credit_payment')} />
            <Button title="Use the standard payment message" variant="secondary" onPress={() => set('sms_tpl_credit_payment', PAYMENT_SMS)} />
          </>
        ) : null}
      </Card>
      <Message text={error} />
      <Button title="Save" onPress={save} busy={busy} disabled={testing.busy || half} />
      <Button title="Cancel" variant="secondary" onPress={() => router.back()} />
    </Screen>
  );
}
