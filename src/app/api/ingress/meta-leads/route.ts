import { after } from 'next/server';

import { prisma } from '@/lib/db';
import { readBody } from '@/lib/http-body';
import { Limits, clientIp } from '@/lib/leads/limits';
import { parseLeadgen, processLead, storeLeads } from '@/lib/leads/meta';
import { metaLeadsConfig } from '@/lib/leads/meta-config';
import { bearerMatches } from '@/lib/n8n-failure';
import { verifyMetaSignature } from '@/lib/wa/verify';

export const dynamic = 'force-dynamic';

/**
 * SA-4: Meta's Lead Ads webhook (GET = the subscription handshake, POST = signed `leadgen` pings).
 * The path is public because Meta calls it. While META_LEADS_ENABLED is blank, and while the key
 * set is incomplete, both answer 404 with no body. Order of the POST, cheapest first: switch,
 * per-IP limit (before any body is read), content type, size, signature over the RAW bytes (the
 * global bucket is only counted after a valid one), JSON, shape. It stores ids only (a ping holds
 * no personal data) and answers 200 fast; the lead is fetched after the answer and by the tick. A
 * signed body that is not ours or not JSON is 200 (a retry changes nothing); a storage error is 500
 * so Meta retries. Nothing from the body goes to a log.
 */
const MAX_BODY = 65_536;
const PER_IP = 300;
const ALL = 1500;
const limits = new Limits();

const status = (code: number, headers: Record<string, string> = {}) => new Response(null, { status: code, headers: { 'cache-control': 'no-store', ...headers } });

export async function GET(request: Request) {
  const cfg = metaLeadsConfig();
  if (!cfg.ready) return status(404);
  const q = new URL(request.url).searchParams;
  if (q.get('hub.mode') !== 'subscribe' || !bearerMatches(`Bearer ${q.get('hub.verify_token') ?? ''}`, cfg.verifyToken)) return status(403);
  const challenge = q.get('hub.challenge') ?? '';
  if (!/^[0-9]{1,30}$/.test(challenge)) return status(400);
  return new Response(challenge, { status: 200, headers: { 'content-type': 'text/plain', 'cache-control': 'no-store' } });
}

export async function POST(request: Request) {
  const cfg = metaLeadsConfig();
  if (!cfg.ready) return status(404);
  const ip = clientIp(request.headers);
  const wait = Math.max(limits.wait(`ml:${ip}`, PER_IP, 60_000), limits.wait('ml:all', ALL, 60_000));
  if (wait > 0) return status(429, { 'retry-after': String(Math.ceil(wait / 1000)) });
  limits.add(`ml:${ip}`);
  if (!(request.headers.get('content-type') ?? '').toLowerCase().startsWith('application/json')) return status(415);
  const raw = await readBody(request, MAX_BODY);
  if (!raw) return status(413);
  if (!verifyMetaSignature({ rawBody: raw, signature: request.headers.get('x-hub-signature-256'), secrets: cfg.appSecrets })) return status(401);
  limits.add('ml:all');

  let body: unknown;
  try {
    body = JSON.parse(raw.toString('utf8'));
  } catch {
    return status(200);
  }
  const leads = parseLeadgen(body, cfg.pageId);
  if (leads.length === 0) return status(200);

  let fresh: string[];
  try {
    fresh = await storeLeads(prisma, cfg, leads);
  } catch (error) {
    console.error('meta leads webhook: not stored', (error as Error)?.name);
    return status(500);
  }
  after(async () => {
    for (const id of fresh) await processLead({ db: prisma, cfg }, id).catch((error: unknown) => console.error('meta leads webhook: intake failed', (error as Error)?.name));
  });
  return status(200);
}
