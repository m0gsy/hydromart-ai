import { after } from 'next/server';

import { attributionOn, parseTracking } from '@/lib/attribution/rules';
import { prisma } from '@/lib/db';
import { forwardDue } from '@/lib/events/forward';
import { n8nConfig } from '@/lib/events/config';
import { readBody } from '@/lib/http-body';
import { withLegalEntities } from '@/lib/legal-entity-scope';
import { AlarmThrottle } from '@/lib/n8n-failure';
import { sendAlarm } from '@/lib/alarm';
import { corsFor, leadFormConfig } from '@/lib/leads/config';
import { createIntake, formVia } from '@/lib/leads/intake';
import { clientIp, holdUntil, ipWait, Limits } from '@/lib/leads/limits';
import { parseLead } from '@/lib/leads/schema';
import { checkToken } from '@/lib/leads/token';

export const dynamic = 'force-dynamic';

/**
 * AI-14: the public lead form's intake (README, "Formulir publik"). No session: abuse is held off
 * by, cheapest first, the closed switch, content type and size, origin, per-IP limits, a honeypot,
 * a signed token with a minimum fill time, strict validation, and a daily cap with an alarm. A new
 * lead and a repeat of the same phone get the same 200, so the form cannot tell who is already a
 * calon mitra. Nothing here reads or sends text to an LLM (src/lib/crm/isolation.test.ts).
 */
const MAX_BODY = 8 * 1024;
const DAILY_CAP = 200;
// Every 200 takes at least this long (see holdUntil); 0 under vitest so the route tests stay fast.
const FLOOR_MS = process.env.VITEST ? 0 : 1000;
const limits = new Limits();
const alarms = new AlarmThrottle(60 * 60_000);

const reply = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  Response.json(body, { status, headers: { 'cache-control': 'no-store', ...headers } });

export async function OPTIONS(request: Request) {
  const config = leadFormConfig();
  const headers = corsFor(request.headers.get('origin'), config?.origins ?? []);
  if (!headers['access-control-allow-origin']) return new Response(null, { status: 403 });
  return new Response(null, { status: 204, headers: { ...headers, 'access-control-allow-methods': 'POST', 'access-control-allow-headers': 'content-type', 'access-control-max-age': '600' } });
}

export async function POST(request: Request) {
  const started = Date.now();
  const config = leadFormConfig();
  if (!config) return reply(503, { code: 'CLOSED' });
  // Every POST counts against its address before anything is read, junk included.
  const ip = clientIp(request.headers);
  const wait = ipWait(limits, ip);
  if (wait > 0) return reply(429, { code: 'LIMIT' }, { 'retry-after': String(wait) });
  limits.add(`any:${ip}`);
  if (!(request.headers.get('content-type') ?? '').toLowerCase().startsWith('application/json')) return reply(415, { code: 'TYPE' });
  const raw = await readBody(request, MAX_BODY);
  if (!raw) return reply(413, { code: 'SIZE' });
  let body: unknown;
  try {
    body = JSON.parse(raw.toString('utf8'));
  } catch {
    return reply(400, { code: 'JSON' });
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return reply(400, { code: 'JSON' });

  const origin = request.headers.get('origin');
  const own = (() => {
    try {
      return new URL(process.env.AI_WEB_URL ?? '').origin;
    } catch {
      return null;
    }
  })();
  if (origin && origin !== own && !config.origins.includes(origin)) return reply(403, { code: 'ORIGIN' });
  const cors = corsFor(origin, config.origins);

  const fields = body as Record<string, unknown>;
  // The honeypot: a person never sees it. Answered as success, and nothing is written.
  if (typeof fields.kantor_url === 'string' && fields.kantor_url !== '') {
    await holdUntil(started, FLOOR_MS);
    return reply(200, { status: 'ok' }, cors);
  }

  const token = checkToken(config.secret, fields.formToken);
  if (token === 'TOKEN') return reply(400, { code: 'TOKEN' }, cors);
  if (token === 'TOO_FAST') return reply(422, { code: 'TOO_FAST', message: 'Isi formulir dengan tenang, lalu kirim lagi.' }, cors);
  if (token === 'EXPIRED') return reply(410, { code: 'EXPIRED', message: 'Formulir sudah kedaluwarsa. Muat ulang halaman ini.' }, cors);

  const parsed = parseLead(fields);
  if (!parsed.ok) return reply(400, { code: 'INVALID', errors: parsed.errors }, cors);
  limits.add(`valid:${ip}`);

  try {
    const day = await withLegalEntities(prisma, [config.legalEntityId], (tx) =>
      // Only leads that came through this form (as the SLA sweep reads them), not staff-made ones.
      tx.prospect.count({ where: { source: 'FORM_WARALABA', legacyApplicationId: null, formConsentAt: { not: null }, createdAt: { gt: new Date(Date.now() - 24 * 3_600_000) } } }),
    );
    if (day >= DAILY_CAP) {
      if (alarms.admit('lead-form-cap') !== null) {
        await sendAlarm(`the public lead form reached ${DAILY_CAP} new calon mitra in 24 hours and now answers 503; look for a flood`);
      }
      return reply(503, { code: 'BUSY', message: 'Formulir sedang ramai. Coba lagi besok.' }, cors);
    }
    // AI-17: with the switch blank this is the call it always was.
    const result = attributionOn()
      ? await createIntake(prisma, config.legalEntityId, parsed.value, undefined, formVia(parsed.value.src, { channel: 'FORM', srcCode: parsed.value.src, ...parseTracking(fields) }))
      : await createIntake(prisma, config.legalEntityId, parsed.value);
    if (result.status === 'created') {
      const { eventId } = result;
      after(async () => {
        const n8n = n8nConfig();
        if (n8n) await forwardDue({ db: prisma, n8n }, { eventId }).catch((error: unknown) => console.error('lead form: hand-over failed', (error as Error)?.name));
      });
    }
    await holdUntil(started, FLOOR_MS);
    return reply(200, { status: 'ok' }, cors);
  } catch (error) {
    console.error('lead form: not saved', (error as Error)?.name);
    return reply(503, { code: 'RETRY', message: 'Formulir belum terkirim. Coba lagi sebentar.' }, cors);
  }
}
