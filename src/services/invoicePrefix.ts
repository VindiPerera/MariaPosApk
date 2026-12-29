import { getRandomBytes } from 'expo-crypto';

// No 0/O or 1/I, which look alike on a printed bill. 32 characters, so every byte maps evenly.
const CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/**
 * Bill number prefix for this phone, e.g. "MK7Q". The cloud identifies a sale by its invoice
 * number, so two devices in one shop must never share a prefix.
 */
export const randomInvoicePrefix = () =>
  `M${Array.from(getRandomBytes(3), (b) => CHARS[b % CHARS.length]).join('')}`;

export const isValidInvoicePrefix = (value: string) => /^[A-Z0-9]{2,6}$/.test(value);
