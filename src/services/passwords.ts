import { pbkdf2Async } from '@noble/hashes/pbkdf2.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js';
import { getRandomBytes } from 'expo-crypto';

// Runs in JavaScript, so this balances login speed on cheap phones against guessing cost.
// The count is stored in each hash and can be raised later without breaking old passwords.
const ITERATIONS = 20_000;

const derive = (password: string, salt: Uint8Array, c: number) =>
  pbkdf2Async(sha256, password.normalize('NFKC'), salt, { c, dkLen: 32 });

/** Returns 'pbkdf2-sha256$iterations$salt$hash'. The desktop's plain SHA-256 is not used here. */
export async function hashPassword(password: string): Promise<string> {
  const salt = getRandomBytes(16);
  const hash = await derive(password, salt, ITERATIONS);
  return ['pbkdf2-sha256', ITERATIONS, bytesToHex(salt), bytesToHex(hash)].join('$');
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [scheme, iterations, salt, hash] = stored.split('$');
  if (scheme !== 'pbkdf2-sha256' || !salt || !hash) return false;
  const actual = bytesToHex(await derive(password, hexToBytes(salt), Number(iterations)));
  let difference = actual.length ^ hash.length;
  for (let i = 0; i < actual.length; i += 1) difference |= actual.charCodeAt(i) ^ hash.charCodeAt(i);
  return difference === 0;
}
