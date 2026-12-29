import crypto from 'node:crypto';
import { promisify } from 'node:util';

const scryptAsync = promisify(crypto.scrypt);

const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const KEY_LEN = 64;
const SALT_LEN = 16;

export const USERNAME_REGEX = /^[a-z0-9._-]{2,40}$/;

export function normalizeUsername(raw: string): string {
  return raw.trim().toLowerCase();
}

export function validateUsername(raw: unknown): { ok: true; username: string } | { ok: false; error: string } {
  if (typeof raw !== 'string') {
    return { ok: false, error: 'Gebruikersnaam is verplicht.' };
  }
  const username = normalizeUsername(raw);
  if (!USERNAME_REGEX.test(username)) {
    return {
      ok: false,
      error: 'Gebruikersnaam moet 2 tot 40 tekens zijn (letters, cijfers, punt, streepje of underscore).',
    };
  }
  return { ok: true, username };
}

export function validatePassword(raw: unknown): { ok: true; password: string } | { ok: false; error: string } {
  if (typeof raw !== 'string') {
    return { ok: false, error: 'Wachtwoord is verplicht.' };
  }
  if (raw.length < 8) {
    return { ok: false, error: 'Wachtwoord moet minstens 8 tekens bevatten.' };
  }
  if (raw.length > 128) {
    return { ok: false, error: 'Wachtwoord mag maximaal 128 tekens bevatten.' };
  }
  return { ok: true, password: raw };
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(SALT_LEN);
  const derived = (await scryptAsync(password, salt, KEY_LEN)) as Buffer;
  return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt.toString('hex')}$${derived.toString('hex')}`;
}

export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  const parts = storedHash.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [, , , , saltHex, expectedHex] = parts;
  if (!saltHex || !expectedHex) return false;

  try {
    const salt = Buffer.from(saltHex, 'hex');
    const expected = Buffer.from(expectedHex, 'hex');
    const derived = (await scryptAsync(password, salt, expected.length)) as Buffer;
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export function generateSessionToken(): { rawToken: string; tokenHash: string } {
  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashSessionToken(rawToken);
  return { rawToken, tokenHash };
}

export function hashSessionToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

// Lightweight in-memory rate limiter for failed logins (15 attempts per 15 minutes per key)
const failedAttempts = new Map<string, { count: number; resetAt: number }>();
const WINDOW_MS = 15 * 60 * 1000;
const MAX_ATTEMPTS = 15;
const MAX_TRACKED_KEYS = 2000;

function pruneExpiredAttempts(now: number): void {
  for (const [k, v] of failedAttempts) {
    if (now > v.resetAt) {
      failedAttempts.delete(k);
    }
  }
}

export function checkLoginRateLimit(key: string): boolean {
  const now = Date.now();
  const entry = failedAttempts.get(key);
  if (!entry) return true;
  if (now > entry.resetAt) {
    failedAttempts.delete(key);
    return true;
  }
  return entry.count < MAX_ATTEMPTS;
}

export function recordFailedLogin(key: string): void {
  const now = Date.now();
  if (failedAttempts.size >= MAX_TRACKED_KEYS && !failedAttempts.has(key)) {
    pruneExpiredAttempts(now);
    if (failedAttempts.size >= MAX_TRACKED_KEYS) {
      const firstKey = failedAttempts.keys().next().value;
      if (firstKey !== undefined) failedAttempts.delete(firstKey);
    }
  }
  const entry = failedAttempts.get(key);
  if (!entry || now > entry.resetAt) {
    failedAttempts.set(key, { count: 1, resetAt: now + WINDOW_MS });
  } else {
    entry.count += 1;
  }
}

export function clearFailedLogin(key: string): void {
  failedAttempts.delete(key);
}
