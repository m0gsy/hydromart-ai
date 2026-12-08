import { after } from 'next/server';

import { prisma } from '@/lib/db';
import { n8nConfig } from '@/lib/events/config';
import { readBody } from '@/lib/http-body';
import { Limits, clientIp } from '@/lib/leads/limits';
import { bearerMatches } from '@/lib/n8n-failure';
import { forwardToHd } from '@/lib/wa/forward';
import { waConfig } from '@/lib/wa/config';
import { processInbound, receive } from '@/lib/wa/inbound';
import { verifyMetaSignature } from '@/lib/wa/verify';
import { parseWebhook } from '@/lib/wa/webhook';

export const dynamic = 'force-dynamic';

/**
 * AI-10: Meta's webhook for WhatsApp number 2 (GET = the subscription handshake, POST = signed
 * deliveries). The path is public because Meta calls it. While WA2_ENABLED is blank, and while the
 * key set is incomplete, both answer 404 with no body: nothing announces that it exists. Order of
 * the POST, cheapest first: switch, per-IP limits (before any body is read), content type, size,
 * signature over the RAW bytes, JSON, shape. A signed body that is not ours or not JSON is answered
 * 200 (a retry would change nothing); a storage error is 500 so Meta retries, and the dedupe row
 * rolled back with it. The answer is only a status; no body, number or text goes to a log.
 */
const MAX_BODY = 262_144;
// Meta bursts and shares addresses, so the limits are generous; a refusal is a 429 and Meta retries.
const PER_IP = 600;
const ALL = 3000;
const limits = new Limits();

const status = (code: number, headers: Record<string, string> = {}) => new Response(null, { status: code, headers: { 'cache-control': 'no-store', ...headers } });

export async function GET(request: Request) {
  const cfg = waConfig();
  if (!cfg.ready) return status(404);
  const q = new URL(request.url).searchParams;
  if (q.get('hub.mode') !== 'subscribe' || !bearerMatches(`Bearer ${q.get('hub.verify_token') ?? ''}`, cfg.verifyToken)) return status(403);
  const challenge = q.get('hub.challenge') ?? '';
  if (!/^[0-9]{1,30}$/.test(challenge)) return status(400);
  return new Response(challenge, { status: 200, headers: { 'content-type': 'text/plain', 'cache-control': 'no-store' } });
}

export async function POST(request: Request) {
  const cfg = waConfig();
  if (!cfg.ready) return status(404);
  const ip = clientIp(request.headers);
  // The global bucket is checked here but only COUNTED after a valid signature, so unsigned traffic cannot starve Meta.
  const wait = Math.max(limits.wait(`wa:${ip}`, PER_IP, 60_000), limits.wait('wa:all', ALL, 60_000));
  if (wait > 0) return status(429, { 'retry-after': String(Math.ceil(wait / 1000)) });
  limits.add(`wa:${ip}`);
  if (!(request.headers.get('content-type') ?? '').toLowerCase().startsWith('application/json')) return status(415);
  const raw = await readBody(request, MAX_BODY);
  if (!raw) return status(413);
  if (!verifyMetaSignature({ rawBody: raw, signature: request.headers.get('x-hub-signature-256'), secrets: cfg.appSecrets })) return status(401);
  limits.add('wa:all');

  let body: unknown;
  try {
    body = JSON.parse(raw.toString('utf8'));
  } catch {
    return status(200);
  }
  const parsed = parseWebhook(body, cfg);
  if (!parsed) return status(200);

  let ids: string[];
  try {
    ids = await receive(prisma, cfg, parsed, new Date());
  } catch (error) {
    console.error('wa webhook: not stored', (error as Error)?.name);
    return status(500);
  }
  // Shared number: store first, then forward. A failed forward is a 500 so Meta retries; the retry's receive() finds the
  // dedupe rows and returns no ids, so nothing is answered twice, and the forward is tried again. (Forward-first would
  // re-forward to HD whenever OUR storage failed.) Answers for this first delivery still go out below.
  let forwarded = true;
  if (cfg.hdForwardUrl !== null && parsed.messages.length + parsed.statuses.length + parsed.templates.length > 0) forwarded = await forwardToHd(cfg.hdForwardUrl, raw, request.headers.get('x-hub-signature-256') ?? '');
  // The 200 goes first; the answers follow, one at a time in arrival order (a crash is the backlog sweep's).
  after(async () => {
    const deps = { db: prisma, cfg, n8n: n8nConfig() };
    for (const id of ids) await processInbound(deps, id).catch((error: unknown) => console.error('wa webhook: answer failed', (error as Error)?.name));
  });
  return status(forwarded ? 200 : 500);
}
