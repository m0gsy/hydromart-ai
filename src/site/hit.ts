// AI-15 (PR-S3): the hit beacon, POST /situs/_hit. First-party counts only: a day, a page and a kind go in, nothing
// about the visitor does (no address, cookie, user agent or referrer is read or stored). The only write the public
// site has besides the lead form, so it is small and shut tight: same origin, 1 KB, a fixed kind list, a page that
// exists, and 60 a minute per address.
import { prisma } from '@/lib/db';
import { readBody } from '@/lib/http-body';
import { clientIp, Limits } from '@/lib/leads/limits';
import { wibDate } from '@/lib/read/format';

import { loadSitemap } from './data';
import { siteMode } from './mode';
import { PAGES } from './pages';

export const MAX_HIT_BODY = 1024;
export const KINDS: readonly string[] = ['VIEW', 'WA_CLICK', 'FORM_SENT'];
const PER_MINUTE = 60;
const limits = new Limits();
// ponytail: one process, one cache; the live page list changes at a publish, a minute of delay is fine.
let live: { at: number; slugs: Set<string> } | null = null;

const done = (status: number, code?: string): Response =>
  code ? Response.json({ code }, { status, headers: { 'cache-control': 'no-store' } }) : new Response(null, { status, headers: { 'cache-control': 'no-store' } });

/** The pages that may be counted: the six in preview, the LIVE ones (the view site_live_pages) on the site. */
async function known(mode: 'preview' | 'live'): Promise<Set<string>> {
  if (mode === 'preview') return new Set(PAGES.map((p) => p.slug));
  if (!live || Date.now() - live.at > 60_000) live = { at: Date.now(), slugs: new Set((await loadSitemap('live')).map((r) => r.slug)) };
  return live.slugs;
}

/** True when the request comes from a page of this very host (the Origin names the Host the request was sent to). */
function sameOrigin(req: Request): boolean {
  try {
    return new URL(req.headers.get('origin') ?? '').host === req.headers.get('host');
  } catch {
    return false;
  }
}

export async function hitResponse(req: Request): Promise<Response> {
  const mode = siteMode();
  if (mode === 'off') return new Response('Not Found', { status: 404, headers: { 'cache-control': 'no-store' } });
  if (!sameOrigin(req)) return done(403, 'ORIGIN');
  const ip = clientIp(req.headers);
  if (limits.wait(`hit:${ip}`, PER_MINUTE, 60_000) > 0) return done(429, 'LIMIT');
  limits.add(`hit:${ip}`);
  if (!(req.headers.get('content-type') ?? '').toLowerCase().startsWith('application/json')) return done(415, 'TYPE');
  const raw = await readBody(req, MAX_HIT_BODY);
  if (!raw) return done(413, 'SIZE');
  let body: { p?: unknown; k?: unknown };
  try {
    body = JSON.parse(raw.toString('utf8'));
  } catch {
    return done(400, 'JSON');
  }
  const page = typeof body?.p === 'string' ? PAGES.find((x) => x.slug === body.p) : undefined;
  if (!page || typeof body.k !== 'string' || !KINDS.includes(body.k)) return done(400, 'INVALID');
  try {
    if (!(await known(mode)).has(page.slug)) return done(400, 'INVALID');
    const day = wibDate(new Date());
    await prisma.$executeRaw`INSERT INTO site_daily_hits (day, path, kind, hits) VALUES (${day}, ${page.path}, ${body.k}, 1)
      ON CONFLICT (day, path, kind, referrer_host, device) DO UPDATE SET hits = site_daily_hits.hits + 1`;
  } catch (error) {
    console.error('site hit: not counted', (error as Error)?.name);
    return done(503, 'RETRY');
  }
  return done(204);
}
