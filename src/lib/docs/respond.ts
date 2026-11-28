// AI-24b: the HTTP side of the public document pages: the security headers (strict CSP of its own, never cached, never
// indexed), the fixed 404 body, and the in-memory per-address counters. Shared by the page route and the receipt route.
import { clientIp, Limits } from '@/lib/leads/limits';

import { DOC_CSP, gonePage } from './page';

export const headersFor = (type: string): Record<string, string> => ({
  'Content-Type': type,
  'Content-Security-Policy': DOC_CSP,
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-store',
  'X-Robots-Tag': 'noindex, nofollow',
});

export const html = (status: number, body: string): Response => new Response(body, { status, headers: headersFor('text/html; charset=utf-8') });
/** The one answer for every link that is off, unknown, expired, revoked or locked. */
export const gone = (): Response => html(404, gonePage());

// The limits assume the proxy appends X-Forwarded-For (clientIp reads its last hop); the per-quote 5-try lock is in the database row, so it holds whatever the address.
// Page opens: 120 an hour per address, so a guessed token cannot be tried at speed.
// ponytail: in memory, one process, like the lead form; a shared table if the AI web ever runs two replicas.
const opens = new Limits();
const OPENS_PER_HOUR = 120;
export function tooManyOpens(headers: Headers): boolean {
  const ip = clientIp(headers);
  if (opens.wait(`open:${ip}`, OPENS_PER_HOUR, 3_600_000) > 0) return true;
  opens.add(`open:${ip}`);
  return false;
}

/** The receipt route's counters. */
export const receiptLimits = new Limits();
export { clientIp };
