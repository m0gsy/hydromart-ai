import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * AI-14: the form token. `<issuedMs>.<nonce>.<hmac>`: proof that a person loaded the page at
 * least 3 seconds ago and at most 2 hours ago. Not single use; the intake is idempotent by phone.
 */
export const MIN_FILL_MS = 3_000;
export const MAX_AGE_MS = 2 * 3_600_000;

const sign = (secret: string, body: string) => createHmac('sha256', secret).update(body).digest('hex');

export function issueToken(secret: string, now = Date.now(), nonce = randomBytes(8).toString('hex')): string {
  const body = `${now}.${nonce}`;
  return `${body}.${sign(secret, body)}`;
}

export type TokenCheck = 'OK' | 'TOKEN' | 'TOO_FAST' | 'EXPIRED';

export function checkToken(secret: string, token: unknown, now = Date.now()): TokenCheck {
  const m = typeof token === 'string' ? /^([0-9]{10,15})\.([0-9a-f]{16})\.([0-9a-f]{64})$/.exec(token) : null;
  if (!m) return 'TOKEN';
  const expected = Buffer.from(sign(secret, `${m[1]}.${m[2]}`));
  if (!timingSafeEqual(expected, Buffer.from(m[3]!))) return 'TOKEN';
  const age = now - Number(m[1]);
  if (age < MIN_FILL_MS) return 'TOO_FAST';
  return age > MAX_AGE_MS ? 'EXPIRED' : 'OK';
}
