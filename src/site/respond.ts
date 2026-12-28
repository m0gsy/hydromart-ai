// AI-15: the HTTP side of the site, shared by the /situs route handlers: the mode guard, the security headers,
// ETag and Cache-Control. A handler is `return pageResponse(req, 'peluang')` and nothing more.
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { ReadableStream } from 'node:stream/web';

import { brandFile, clipFile, fontBytes } from './assets';
import { cssHashFor } from './css';
import { loadPage, loadSitemap } from './data';
import { depotBySlug, depotMeta, depotPath, DEPOTS } from './depots';
import { siteIndexable, siteMode, siteUrl, type SiteMode } from './mode';
import { PAGES, pageBySlug } from './pages';
import { messagePage, renderPage, type PageData, type RenderCtx } from './render';
import { robotsTxt, sitemapXml } from './seo';
import { SCRIPT, SCRIPT_FILE } from './script';

type On = Exclude<SiteMode, 'off'>;
const HTML = 'text/html; charset=utf-8';

/** The AI web the script talks to: SITE_AI_ORIGIN, blank = this page's own origin (the staging preview). */
export function aiOrigin(env: Record<string, string | undefined> = process.env): string {
  try {
    const u = new URL(env.SITE_AI_ORIGIN ?? '');
    // https only; http just for a local AI web. Anything else is blank (this origin), never an error.
    return u.protocol === 'https:' || (u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1')) ? u.origin : '';
  } catch {
    return '';
  }
}

// Hashes, not unsafe-inline: the one inline style is the CSS in css.ts. The one script is a file of this origin
// (script.ts), so script-src is 'self'; it may call this origin and the AI web, and nothing else.
export const csp = (ai: string = aiOrigin(), mode: SiteMode = 'live'): string =>
  `default-src 'none'; style-src ${cssHashFor(mode)}; script-src 'self'; img-src 'self' data:; media-src 'self'; font-src 'self'; connect-src 'self'${ai ? ` ${ai}` : ''}; form-action 'self'; frame-ancestors 'none'; base-uri 'none'`;
// The live site's pages change rarely and are cheap to render: five minutes fresh, a day stale while revalidating.
const LIVE_CACHE = 'public, max-age=300, stale-while-revalidate=86400';

/** The answer when the site is OFF: as if the path did not exist. */
const off = (): Response => new Response('Not Found', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } });

/** If-None-Match: `*`, or any listed tag, weak (W/) or not (weak comparison, as for GET). */
const matches = (header: string | null, etag: string): boolean =>
  header !== null && header.split(',').some((t) => t.trim() === '*' || t.trim().replace(/^W\//, '') === etag);

function send(req: Request, mode: On, o: { status: number; type: string; body: string; cacheable: boolean }): Response {
  const etag = `"${createHash('sha256').update(o.body).digest('hex').slice(0, 32)}"`;
  const headers: Record<string, string> = {
    'Content-Type': o.type,
    'Content-Security-Policy': csp(aiOrigin(), mode),
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    'Cache-Control': o.cacheable && mode === 'live' ? LIVE_CACHE : 'no-store',
    ...(o.cacheable ? { ETag: etag } : {}),
    ...(siteIndexable() ? {} : { 'X-Robots-Tag': 'noindex, nofollow' }),
  };
  if (o.cacheable && matches(req.headers.get('if-none-match'), etag)) return new Response(null, { status: 304, headers });
  return new Response(o.body, { status: o.status, headers });
}

/** An http(s) address from a setting, or null (blank or anything else: no link). */
function webUrl(v: string | undefined): string | null {
  try {
    const u = new URL(v ?? '');
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : null;
  } catch {
    return null;
  }
}

/** How to reach the company, from the settings: the footer of every page shows it, the 404 and 503 pages included. */
function contacts(): Pick<RenderCtx, 'waNumber' | 'privacyUrl' | 'termsUrl' | 'contactEmail'> {
  const wa = process.env.LEAD_FORM_WA_NUMBER?.trim() ?? '';
  return {
    waNumber: /^[0-9]{8,15}$/.test(wa) ? wa : null,
    privacyUrl: webUrl(process.env.SITE_PRIVACY_URL),
    termsUrl: webUrl(process.env.TERMS_URL),
    contactEmail: process.env.SITE_CONTACT_EMAIL?.trim() || null,
  };
}

const context = (mode: On, page: PageData, script = true): RenderCtx => ({ mode, page, origin: siteUrl(), indexable: siteIndexable(), ...contacts(), script, aiOrigin: aiOrigin() });

const notice = (req: Request, mode: On, status: number, title: string, text: string): Response =>
  send(req, mode, { status, type: HTML, body: messagePage(mode, title, text, contacts()), cacheable: false });

/** One page of the site by slug. */
export async function pageResponse(req: Request, slug: string): Promise<Response> {
  const mode = siteMode();
  if (mode === 'off') return off();
  const meta = pageBySlug(slug);
  if (!meta) return notice(req, mode, 404, 'Halaman tidak ditemukan', 'Halaman yang Anda cari tidak ada.');
  try {
    const page = await loadPage(mode, slug);
    if (!page) return notice(req, mode, 404, 'Segera hadir', 'Halaman ini belum tersedia. Silakan kembali lagi nanti.');
    return send(req, mode, { status: 200, type: HTML, body: renderPage(context(mode, page), meta.path), cacheable: true });
  } catch {
    return notice(req, mode, 503, 'Layanan sedang tidak tersedia', 'Silakan coba lagi sebentar lagi.');
  }
}

/** The page of one depot. It is up while "/depot" is: no version of its own in the database. */
export async function depotResponse(req: Request, slug: string): Promise<Response> {
  const mode = siteMode();
  if (mode === 'off') return off();
  const depot = depotBySlug(slug);
  if (!depot) return notice(req, mode, 404, 'Halaman tidak ditemukan', 'Halaman yang Anda cari tidak ada.');
  try {
    const list = await loadPage(mode, 'depot');
    if (!list) return notice(req, mode, 404, 'Segera hadir', 'Halaman ini belum tersedia. Silakan kembali lagi nanti.');
    const ctx = { ...context(mode, { slug: list.slug, ...depotMeta(depot) }), depot };
    return send(req, mode, { status: 200, type: HTML, body: renderPage(ctx, depotPath(depot)), cacheable: true });
  } catch {
    return notice(req, mode, 503, 'Layanan sedang tidak tersedia', 'Silakan coba lagi sebentar lagi.');
  }
}

export function robotsResponse(req: Request): Response {
  const mode = siteMode();
  return mode === 'off' ? off() : send(req, mode, { status: 200, type: 'text/plain; charset=utf-8', body: robotsTxt(siteIndexable(), siteUrl()), cacheable: true });
}

export async function sitemapResponse(req: Request): Promise<Response> {
  const mode = siteMode();
  const origin = siteUrl();
  if (mode === 'off' || !origin) return off();
  try {
    const live = await loadSitemap(mode);
    const pages = PAGES.flatMap((p) => {
      const row = live.find((l) => l.slug === p.slug);
      if (!row) return [];
      const below = p.slug === 'depot' ? DEPOTS.map((d) => ({ path: depotPath(d), lastmod: null })) : [];
      return [{ path: p.path, lastmod: row.lastmod }, ...below];
    });
    return send(req, mode, { status: 200, type: 'application/xml; charset=utf-8', body: sitemapXml(origin, pages), cacheable: true });
  } catch {
    return notice(req, mode, 503, 'Layanan sedang tidak tersedia', 'Silakan coba lagi sebentar lagi.');
  }
}

/**
 * A version of a page, any status, as the public would see it (PR-S2). The caller (the CMS route) has already checked the
 * staff session: nothing here knows who asks. Never cached, never indexed, framed only by the staff app itself.
 */
export async function previewResponse(req: Request, page: PageData): Promise<Response> {
  const res = send(req, 'preview', { status: 200, type: HTML, body: renderPage(context('preview', page, false), pageBySlug(page.slug)?.path ?? '/'), cacheable: false });
  const headers = new Headers(res.headers);
  headers.set('Content-Security-Policy', csp(aiOrigin(), 'preview').replace("frame-ancestors 'none'", "frame-ancestors 'self'"));
  headers.set('X-Frame-Options', 'SAMEORIGIN');
  headers.set('X-Robots-Tag', 'noindex, nofollow');
  return new Response(res.body, { status: res.status, headers });
}

/** The site script by its content-hash name: a year in the cache, because a changed script has a new name. */
export function scriptResponse(file: string): Response {
  if (siteMode() === 'off' || file !== SCRIPT_FILE) return off();
  return new Response(SCRIPT, {
    headers: { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'public, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff' },
  });
}

/** A site font by its content-hash name: a year in the cache, because a changed font has a new name. */
export function fontResponse(file: string): Response {
  const bytes = siteMode() === 'off' ? null : fontBytes(file);
  if (!bytes) return off();
  return new Response(new Uint8Array(bytes), {
    headers: { 'Content-Type': 'font/woff2', 'Cache-Control': 'public, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff' },
  });
}

/** The logo, the photos and the proposal (as a download), by their fixed names (a day in the cache: the name does not change with the file; five minutes for the proposal, which changes when the promo ends). */
export function brandResponse(file: string, range: string | null = null): Response {
  const clip = siteMode() === 'off' ? null : clipFile(file);
  if (clip) return clipResponse(clip, range);
  const bytes = siteMode() === 'off' ? null : brandFile(file);
  if (!bytes) return off();
  const type = file.endsWith('.webp') ? 'image/webp' : file.endsWith('.pdf') ? 'application/pdf' : 'image/png';
  return new Response(new Uint8Array(bytes), {
    headers: { 'Content-Type': type, 'Cache-Control': `public, max-age=${type === 'application/pdf' ? 300 : 86400}`, 'X-Content-Type-Options': 'nosniff', ...(type === 'application/pdf' && { 'Content-Disposition': `attachment; filename="${file}"` }) },
  });
}

/** A depot clip, whole or the one part the player asks for: Safari plays no video from a server without ranges. */
function clipResponse({ path, size }: { path: string; size: number }, range: string | null): Response {
  const headers = { 'Content-Type': 'video/mp4', 'Cache-Control': 'public, max-age=86400', 'X-Content-Type-Options': 'nosniff', 'Accept-Ranges': 'bytes' };
  // "bytes=a-b", "bytes=a-" or "bytes=-n" (the last n); anything else, a list of ranges included, gets the whole file.
  const [, from, to] = /^bytes=(\d*)-(\d*)$/.exec(range ?? '') ?? [];
  const part = !!(from || to);
  const start = from ? Number(from) : part ? Math.max(0, size - Number(to)) : 0;
  const end = from && to ? Math.min(Number(to), size - 1) : size - 1;
  if (start > end) return new Response(null, { status: 416, headers: { ...headers, 'Content-Range': `bytes */${size}` } });
  // The file opens at the first read: the answer to a HEAD request is never read, and an open file would stay behind.
  const read = async function* () {
    yield* createReadStream(path, { start, end });
  };
  return new Response(ReadableStream.from(read()) as BodyInit, { status: part ? 206 : 200, headers: { ...headers, 'Content-Length': String(end - start + 1), ...(part && { 'Content-Range': `bytes ${start}-${end}/${size}` }) } });
}
