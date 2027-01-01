import { randomUUID } from 'expo-crypto';
import type { Database } from '@/db/database';
import { logAction } from './audit';
import { getCredit, getCustomer } from './customers';
import { callCloud, saveSmsCredits } from './license';
import { formatMoney } from './money';
import { can, type Actor } from './permissions';
import type { Settings } from './settings';
import { localNow } from './time';

/** What a reminder will say. Plain text, because other letters make an SMS cost more. */
export const reminderText = (name: string, owed: number, settings: Settings) =>
  [`Dear ${name}, you have ${formatMoney(owed, settings)} to pay at ${settings.bill_name}.`, settings.bill_phone && `Call ${settings.bill_phone}.`, 'Thank you.']
    .filter(Boolean).join(' ').slice(0, 1000);

const PROBLEMS: Record<string, string> = {
  disabled: 'SMS is not turned on for this shop. Ask your MariaPoS provider.',
  duplicate: 'This customer was already reminded today.',
  invalid_phone: 'This phone number cannot receive an SMS.',
  insufficient_credits: 'There are no SMS left. Ask your MariaPoS provider for more.',
  failed: 'The SMS could not be sent. Try again later.',
};

/** Texts a customer what they still owe. The cloud sends it, at most once a day for each customer. */
export async function sendCreditReminder(db: Database, actor: Actor, customerId: number, settings: Settings): Promise<void> {
  if (!can(actor, 'can_access_credit')) throw new Error('You are not allowed to use customer credit.');
  const [customer, credit] = await Promise.all([getCustomer(db, customerId), getCredit(db, customerId)]);
  if (!customer?.phone) throw new Error('This customer has no phone number.');
  if (!(credit.owed > 0)) throw new Error('This customer does not owe anything.');
  const row = await db.get<{ uuid: string }>('SELECT uuid FROM customers WHERE id = ?', [customerId]);
  const answer = await callCloud(db, 'sms/send', { body: {
    phone: customer.phone, message: reminderText(customer.name, credit.owed, settings), type: 'credit_reminder', ref: `${row!.uuid}:${localNow().slice(0, 10)}`,
  } });
  const status = String(answer.status);
  if (typeof answer.sms_credits_remaining === 'number') await saveSmsCredits(db, answer.sms_credits_remaining, status !== 'disabled');
  if (status !== 'sent') throw new Error(PROBLEMS[status] ?? PROBLEMS.failed);
  await logAction(db, actor, 'SMS_REMINDER', { type: 'customer', id: customerId, details: `${customer.name}: ${credit.owed}` });
}

/** What a customer gets after paying on credit. */
export const paymentText = (name: string, paid: number, owed: number, settings: Settings) =>
  [`Dear ${name}, ${settings.bill_name} received your payment of ${formatMoney(paid, settings)}.`, owed > 0 ? `Still to pay: ${formatMoney(owed, settings)}.` : 'Nothing is left to pay.', 'Thank you.']
    .join(' ').slice(0, 1000);

/** Texts a customer about a credit payment that was just saved. Returns false when the shop or the customer has no SMS. */
export async function sendPaymentSms(db: Database, customerId: number, paid: number, settings: Settings): Promise<boolean> {
  if (settings.sms_enabled !== '1' || settings.sms_credit_payment_enabled !== '1') return false;
  const [customer, credit] = await Promise.all([getCustomer(db, customerId), getCredit(db, customerId)]);
  if (!customer?.phone) return false;
  const answer = await callCloud(db, 'sms/send', { body: {
    phone: customer.phone, message: paymentText(customer.name, paid, credit.owed, settings), type: 'credit', ref: `payment:${randomUUID()}`,
  } });
  const status = String(answer.status);
  if (typeof answer.sms_credits_remaining === 'number') await saveSmsCredits(db, answer.sms_credits_remaining, status !== 'disabled');
  if (status !== 'sent') throw new Error(PROBLEMS[status] ?? PROBLEMS.failed);
  return true;
}
