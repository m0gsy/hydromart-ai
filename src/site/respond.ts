// AI-15: the HTTP side of the site, shared by the /situs route handlers: the mode guard, the security headers,
// ETag and Cache-Control. A handler is `return pageResponse(req, 'peluang')` and nothing more.
import { createHash } from 'node:crypto';

import { wibDate } from '@/lib/read/format';

import { blockRefs } from './blocks';
import { cssHashOf, type Arah } from './css';
import { loadClaims, loadPage, loadSitemap } from './data';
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
export const csp = (ai: string = aiOrigin(), arah: Arah = 'a'): string =>
  `default-src 'none'; style-src ${cssHashOf(arah)}; script-src 'self'; img-src 'self' data:; connect-src 'self'${ai ? ` ${ai}` : ''}; form-action 'self'; frame-ancestors 'none'; base-uri 'none'`;
// The live site's pages change rarely and are cheap to render: five minutes fresh, a day stale while revalidating.
const LIVE_CACHE = 'public, max-age=300, stale-while-revalidate=86400';

/** The answer when the site is OFF: as if the path did not exist. */
const off = (): Response => new Response('Not Found', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } });

/** If-None-Match: `*`, or any listed tag, weak (W/) or not (weak comparison, as for GET). */
const matches = (header: string | null, etag: string): boolean =>
  header !== null && header.split(',').some((t) => t.trim() === '*' || t.trim().replace(/^W\//, '') === etag);

function send(req: Request, mode: On, o: { status: number; type: string; body: string; cacheable: boolean; arah?: Arah }): Response {
  const etag = `"${createHash('sha256').update(o.body).digest('hex').slice(0, 32)}"`;
  const headers: Record<string, string> = {
    'Content-Type': o.type,
    'Content-Security-Policy': csp(aiOrigin(), o.arah),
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

/** ?arah=b picks direction B, in preview only: the live site ignores the parameter (the design gate G4 is the owner's pick). */
export const arahOf = (req: Request, mode: On): Arah => (mode === 'preview' && new URL(req.url).searchParams.get('arah') === 'b' ? 'b' : 'a');

function context(mode: On, page: PageData, claims: RenderCtx['claims'], script = true, arah: Arah = 'a'): RenderCtx {
  const wa = process.env.LEAD_FORM_WA_NUMBER?.trim() ?? '';
  let privacyUrl: string | null = null;
  try {
    const u = new URL(process.env.SITE_PRIVACY_URL ?? '');
    privacyUrl = u.protocol === 'https:' || u.protocol === 'http:' ? u.href : null;
  } catch {
    // no privacy link configured
  }
  return {
    mode,
    page,
    claims,
    today: wibDate(new Date()),
    origin: siteUrl(),
    indexable: siteIndexable(),
    waNumber: /^[0-9]{8,15}$/.test(wa) ? wa : null,
    privacyUrl,
    contactEmail: process.env.SITE_CONTACT_EMAIL?.trim() || null,
    script,
    aiOrigin: aiOrigin(),
    arah,
  };
}

const bare = { privacyUrl: null, contactEmail: null };
const notice = (req: Request, mode: On, status: number, title: string, text: string): Response =>
  send(req, mode, { status, type: HTML, body: messagePage(mode, title, text, bare), cacheable: false });

/** One page of the site by slug. */
export async function pageResponse(req: Request, slug: string): Promise<Response> {
  const mode = siteMode();
  if (mode === 'off') return off();
  const meta = pageBySlug(slug);
  if (!meta) return notice(req, mode, 404, 'Halaman tidak ditemukan', 'Halaman yang Anda cari tidak ada.');
  try {
    const page = await loadPage(mode, slug);
    if (!page) return notice(req, mode, 404, 'Segera hadir', 'Halaman ini belum tersedia. Silakan kembali lagi nanti.');
    const refs = blockRefs(page.blocks);
    const arah = arahOf(req, mode);
    const ctx = context(mode, page, await loadClaims(mode, refs.claimIds, refs.figureKeys), true, arah);
    return send(req, mode, { status: 200, type: HTML, body: renderPage(ctx, meta.path), cacheable: true, arah });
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
      return row ? [{ path: p.path, lastmod: row.lastmod }] : [];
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
export async function previewResponse(req: Request, page: PageData | null): Promise<Response> {
  const meta = page ? pageBySlug(page.slug) : undefined;
  let res: Response;
  try {
    if (!page || !meta) {
      res = notice(req, 'preview', 200, 'Draf belum lengkap', 'Isi halaman belum valid, jadi belum bisa ditampilkan. Lengkapi dan simpan dulu.');
    } else {
      const refs = blockRefs(page.blocks);
      const ctx = context('preview', page, await loadClaims('preview', refs.claimIds, refs.figureKeys), false);
      res = send(req, 'preview', { status: 200, type: HTML, body: renderPage(ctx, meta.path), cacheable: false });
    }
  } catch {
    res = notice(req, 'preview', 503, 'Layanan sedang tidak tersedia', 'Silakan coba lagi sebentar lagi.');
  }
  const headers = new Headers(res.headers);
  headers.set('Content-Security-Policy', csp().replace("frame-ancestors 'none'", "frame-ancestors 'self'"));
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
