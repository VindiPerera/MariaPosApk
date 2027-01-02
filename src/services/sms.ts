import { randomUUID } from 'expo-crypto';
import type { Database } from '@/db/database';
import { logAction } from './audit';
import { getCredit, getCustomer, type CreditBill } from './customers';
import { callCloud, saveSmsCredits } from './license';
import { formatMoney } from './money';
import { can, type Actor } from './permissions';
import { loadSettings, type Settings } from './settings';
import { hasOwnSms, mobileNumber, paymentSms, queueSms, type Sms } from './smsMessages';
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
  refused: 'SMSLenz did not accept the message. Check the account under Settings, SMS.',
};
/** Trying these again cannot help. */
const FINAL = ['sent', 'duplicate', 'invalid_phone'];

const SMSLENZ = 'https://smslenz.lk/api/send-sms';
const TIMEOUT = 15_000;
/** Older messages are no longer news. */
const KEEP_DAYS = 3;
const MAX_REFUSED = 3;

/** Sends with the shop's own account, straight to SMSLenz. */
async function sendOwn(settings: Settings, sms: Sms): Promise<string> {
  const number = mobileNumber(sms.phone);
  if (!number) return 'invalid_phone';
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT);
  try {
    const response = await fetch(SMSLENZ, {
      method: 'POST', signal: controller.signal, headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
      body: Object.entries({ user_id: settings.sms_api_user_id, api_key: settings.sms_api_key, sender_id: settings.sms_sender_id, contact: number, message: sms.message })
        .map(([key, value]) => `${key}=${encodeURIComponent(value)}`).join('&'),
    });
    const answer = await response.json().catch(() => null) as { success?: unknown } | null;
    return response.ok && answer?.success ? 'sent' : 'refused';
  } catch {
    throw new Error('Cannot reach SMSLenz. Check your internet connection.');
  } finally {
    clearTimeout(timer);
  }
}

async function sendByCloud(db: Database, sms: Sms): Promise<string> {
  const answer = await callCloud(db, 'sms/send', { body: { phone: sms.phone, message: sms.message.slice(0, 1000), type: sms.type, ref: sms.ref } });
  const status = String(answer.status);
  if (typeof answer.sms_credits_remaining === 'number') await saveSmsCredits(db, answer.sms_credits_remaining, status !== 'disabled');
  return status;
}

/** Sends one message, and writes down that it is done. Throws when nobody could be reached. */
async function send(db: Database, settings: Settings, sms: Sms): Promise<string> {
  if (await db.get('SELECT 1 AS found FROM sms_log WHERE ref = ?', [sms.ref])) return 'duplicate';
  const status = hasOwnSms(settings) ? await sendOwn(settings, sms) : await sendByCloud(db, sms);
  if (FINAL.includes(status)) {
    await db.write(async (tx) => {
      // Not for a wrong number, so a reminder can go out again after it was corrected
      if (status !== 'invalid_phone') await tx.run('INSERT OR IGNORE INTO sms_log (ref, phone, message, status) VALUES (?, ?, ?, ?)', [sms.ref, sms.phone, sms.message, status]);
      await tx.run('DELETE FROM sms_pending WHERE ref = ?', [sms.ref]);
    });
  }
  return status;
}

let sending: Promise<void> | null = null;
/** Sends what is in the queue. Never runs twice at once, so nobody gets a message twice. */
export function sendWaitingSms(db: Database): Promise<void> {
  sending ??= sendQueue(db).finally(() => { sending = null; });
  return sending;
}

async function sendQueue(db: Database): Promise<void> {
  if (!(await countWaitingSms(db))) return;
  await db.run("DELETE FROM sms_pending WHERE created_at < datetime('now', 'localtime', ?)", [`-${KEEP_DAYS} days`]);
  const settings = await loadSettings(db);
  const own = hasOwnSms(settings);
  if (!own && settings.sms_enabled !== '1') return;
  // Bills are only queued for the shop's own account. The cloud makes its own bill SMS.
  const rows = await db.all<Sms>(`SELECT ref, type, phone, message FROM sms_pending ${own ? '' : "WHERE type != 'bill'"} ORDER BY id DESC`);
  let refused = 0;
  // Newest first, so a message that is always refused never holds up the others
  for (const sms of rows) {
    if (!FINAL.includes(await send(db, settings, sms))) refused += 1;
    // Then the account or the credit is the problem
    if (refused >= MAX_REFUSED) return;
  }
}

export const countWaitingSms = async (db: Database) => (await db.get<{ n: number }>('SELECT COUNT(*) AS n FROM sms_pending'))!.n;

/** Proves that the account in Settings works. */
export async function sendTestSms(db: Database, actor: Actor, settings: Settings, phone: string): Promise<void> {
  if (actor.role !== 'admin') throw new Error('Only an admin can send a test SMS.');
  const status = await send(db, settings, { ref: `test:${randomUUID()}`, type: 'test', phone, message: `Test message from ${settings.bill_name}.` });
  if (status !== 'sent') throw new Error(PROBLEMS[status] ?? PROBLEMS.failed);
}

/** Texts a customer what they still owe, at most once a day for each customer. */
export async function sendCreditReminder(db: Database, actor: Actor, customerId: number, settings: Settings): Promise<void> {
  if (!can(actor, 'can_access_credit')) throw new Error('You are not allowed to use customer credit.');
  const [customer, credit] = await Promise.all([getCustomer(db, customerId), getCredit(db, customerId)]);
  if (!customer?.phone) throw new Error('This customer has no phone number.');
  if (!(credit.owed > 0)) throw new Error('This customer does not owe anything.');
  const row = await db.get<{ uuid: string }>('SELECT uuid FROM customers WHERE id = ?', [customerId]);
  const status = await send(db, settings, {
    phone: customer.phone, message: reminderText(customer.name, credit.owed, settings), type: 'credit_reminder', ref: `${row!.uuid}:${localNow().slice(0, 10)}`,
  });
  if (status !== 'sent') throw new Error(PROBLEMS[status] ?? PROBLEMS.failed);
  await logAction(db, actor, 'SMS_REMINDER', { type: 'customer', id: customerId, details: `${customer.name}: ${credit.owed}` });
}

/**
 * Texts a customer about a credit payment that was just saved. `before` is what was owed until then.
 * 'none': the shop or the customer has no SMS. 'waiting': nobody could be reached, so it is sent later.
 */
export async function sendPaymentSms(
  db: Database, customerId: number, payment: { before: CreditBill[]; method: string }, settings: Settings,
): Promise<'sent' | 'waiting' | 'none'> {
  if ((!hasOwnSms(settings) && settings.sms_enabled !== '1') || settings.sms_credit_payment_enabled !== '1') return 'none';
  const customer = await getCustomer(db, customerId);
  if (!customer?.phone || !payment.before.length) return 'none';
  const after = await db.all<Pick<CreditBill, 'id' | 'paid_amount' | 'remaining'>>(
    'SELECT id, paid_amount, remaining_amount AS remaining FROM credit_bills WHERE customer_id = ?', [customerId]);
  const message = paymentSms({ date: localNow(), customer: customer.name, after, ...payment }, settings);
  if (!message) return 'none';
  const sms: Sms = { ref: `payment:${randomUUID()}`, type: 'credit', phone: customer.phone, message };
  let status;
  try {
    status = await send(db, settings, sms);
  } catch {
    await queueSms(db, sms);
    return 'waiting';
  }
  if (status === 'sent') return 'sent';
  if (status === 'refused' || status === 'failed') { await queueSms(db, sms); return 'waiting'; }
  throw new Error(PROBLEMS[status] ?? PROBLEMS.failed);
}
