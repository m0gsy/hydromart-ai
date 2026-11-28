import { sendAlarm } from '@/lib/alarm';
import { prisma } from '@/lib/db';
import { docsConfig } from '@/lib/docs/config';
import { parseToken } from '@/lib/docs/link';
import { acceptQuote } from '@/lib/docs/public';
import { clientIp, gone, receiptLimits } from '@/lib/docs/respond';
import { readBody } from '@/lib/http-body';
import { holdUntil, ipWait } from '@/lib/leads/limits';
import { AlarmThrottle } from '@/lib/n8n-failure';

export const dynamic = 'force-dynamic';

/**
 * AI-24b: the "bukti terima" (spec 2.6): a name and the last four digits of the number on file. The defences are those of
 * /api/public/leads: the closed switch (404), content type, 4 KB, per-address limits, a one-second floor. No address and no
 * user agent is kept. A page form (urlencoded) is answered with a redirect back to the page; a JSON caller gets a status.
 */
const MAX_BODY = 4 * 1024;
const FLOOR_MS = process.env.VITEST ? 0 : 1000;
const alarms = new AlarmThrottle(60 * 60_000);

const reply = (status: number, body: unknown, headers: Record<string, string> = {}) => Response.json(body, { status, headers: { 'cache-control': 'no-store', ...headers } });
const back = (token: string, s: string) => new Response(null, { status: 303, headers: { location: `/dok/p/${token}?s=${s}`, 'cache-control': 'no-store' } });

export async function POST(request: Request) {
  const started = Date.now();
  if (!docsConfig().links) return gone();
  const ip = clientIp(request.headers);
  const wait = ipWait(receiptLimits, ip);
  if (wait > 0) return reply(429, { code: 'LIMIT' }, { 'retry-after': String(wait) });
  receiptLimits.add(`any:${ip}`);
  const type = (request.headers.get('content-type') ?? '').toLowerCase();
  const form = type.startsWith('application/x-www-form-urlencoded');
  if (!form && !type.startsWith('application/json')) return reply(415, { code: 'TYPE' });
  const raw = await readBody(request, MAX_BODY);
  if (!raw) return reply(413, { code: 'SIZE' });
  let fields: Record<string, unknown>;
  try {
    const text = raw.toString('utf8');
    const parsed: unknown = form ? Object.fromEntries(new URLSearchParams(text)) : JSON.parse(text);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return reply(400, { code: 'JSON' });
    fields = parsed as Record<string, unknown>;
  } catch {
    return reply(400, { code: 'JSON' });
  }
  const token = parseToken(fields.token) ? (fields.token as string) : null;
  if (!token) {
    await holdUntil(started, FLOOR_MS);
    return gone();
  }
  receiptLimits.add(`valid:${ip}`);
  try {
    const result = await acceptQuote(prisma, token, fields.name, fields.last4, new Date());
    if (result === 'LOCKED' && alarms.admit('quote-locked') !== null) {
      await sendAlarm('a quote link was locked after 5 wrong tries of the last four digits; Sales should check who holds the link').catch(() => undefined);
    }
    await holdUntil(started, FLOOR_MS);
    if (result === 'GONE') return gone();
    const flash = result === 'OK' ? 'ok' : result === 'INVALID' ? 'singkat' : 'salah';
    if (form) return back(token, flash);
    return result === 'OK' ? reply(200, { status: 'ok' }) : reply(422, { code: result === 'INVALID' ? 'INVALID' : 'WRONG' });
  } catch (error) {
    console.error('doc link: receipt not saved', (error as Error)?.name);
    return reply(503, { code: 'RETRY' });
  }
}
