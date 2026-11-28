// AI-15: the HTTP side of the site, shared by the /situs route handlers: the mode guard, the security headers,
// ETag and Cache-Control. A handler is `return pageResponse(req, 'peluang')` and nothing more.
import { createHash } from 'node:crypto';

import { wibDate } from '@/lib/read/format';

import { blockRefs } from './blocks';
import { CSS_HASH } from './css';
import { loadClaims, loadPage, loadSitemap } from './data';
import { siteIndexable, siteMode, siteUrl, type SiteMode } from './mode';
import { PAGES, pageBySlug } from './pages';
import { messagePage, renderPage, type PageData, type RenderCtx } from './render';
import { robotsTxt, sitemapXml } from './seo';

type On = Exclude<SiteMode, 'off'>;
const HTML = 'text/html; charset=utf-8';

// Hashes, not unsafe-inline: the one inline style is the CSS in css.ts. No script is allowed on a page yet.
const CSP = `default-src 'none'; style-src ${CSS_HASH}; img-src 'self' data:; form-action 'self'; frame-ancestors 'none'; base-uri 'none'`;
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
    'Content-Security-Policy': CSP,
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

function context(mode: On, page: PageData, claims: RenderCtx['claims']): RenderCtx {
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
    const ctx = context(mode, page, await loadClaims(mode, refs.claimIds, refs.figureKeys));
    return send(req, mode, { status: 200, type: HTML, body: renderPage(ctx, meta.path), cacheable: true });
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
      const ctx = context('preview', page, await loadClaims('preview', refs.claimIds, refs.figureKeys));
      res = send(req, 'preview', { status: 200, type: HTML, body: renderPage(ctx, meta.path), cacheable: false });
    }
  } catch {
    res = notice(req, 'preview', 503, 'Layanan sedang tidak tersedia', 'Silakan coba lagi sebentar lagi.');
  }
  const headers = new Headers(res.headers);
  headers.set('Content-Security-Policy', CSP.replace("frame-ancestors 'none'", "frame-ancestors 'self'"));
  headers.set('X-Frame-Options', 'SAMEORIGIN');
  headers.set('X-Robots-Tag', 'noindex, nofollow');
  return new Response(res.body, { status: res.status, headers });
}
