import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { PageData } from './render';

const page: PageData = { slug: 'beranda', title: 'Beranda', metaTitle: 'Hydromart', metaDescription: 'Deskripsi.', blocks: [{ type: 'PARAGRAPH', text: 'Isi halaman.' }] };
const data = vi.hoisted(() => ({ loadPage: vi.fn(), loadClaims: vi.fn(), loadSitemap: vi.fn() }));
vi.mock('./data', () => data);

import { GET as home } from '@/app/situs/route';
import { GET as bySlug } from '@/app/situs/[slug]/route';
import { GET as robots } from '@/app/situs/robots.txt/route';
import { GET as sitemap } from '@/app/situs/sitemap.xml/route';

const req = (path = '/situs', headers: Record<string, string> = {}) => new Request(`http://localhost:3000${path}`, { headers });
const slug = (s: string) => ({ params: Promise.resolve({ slug: s }) });

beforeEach(() => {
  data.loadPage.mockResolvedValue(page);
  data.loadClaims.mockResolvedValue([]);
  data.loadSitemap.mockResolvedValue([{ slug: 'beranda', lastmod: '2026-12-01' }, { slug: 'faq', lastmod: '2026-12-02' }]);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe('SITE_MODE blank: every /situs handler is a 404 and reads nothing', () => {
  it.each([undefined, '', 'maybe'])('SITE_MODE=%s', async (mode) => {
    if (mode !== undefined) vi.stubEnv('SITE_MODE', mode);
    else vi.stubEnv('SITE_MODE', '');
    vi.stubEnv('SITE_URL', 'https://hydromart.id');
    for (const res of [await home(req()), await bySlug(req('/situs/faq'), slug('faq')), await bySlug(req('/situs/x'), slug('x')), robots(req()), await sitemap(req())]) {
      expect(res.status).toBe(404);
      expect(await res.text()).toBe('Not Found');
    }
    expect(data.loadPage).not.toHaveBeenCalled();
    expect(data.loadSitemap).not.toHaveBeenCalled();
  });
});

describe('preview', () => {
  beforeEach(() => vi.stubEnv('SITE_MODE', 'preview'));

  it('serves html with noindex, no cache and the security headers, and sets no cookie', async () => {
    const res = await home(req());
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('text/html; charset=utf-8');
    expect(res.headers.get('x-robots-tag')).toBe('noindex, nofollow');
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('content-security-policy')).toMatch(/^default-src 'none'; style-src 'sha256-[A-Za-z0-9+/=]+'; .*frame-ancestors 'none'/);
    expect(res.headers.get('content-security-policy')).not.toContain('unsafe-inline');
    expect(res.headers.get('content-security-policy')).toContain("img-src 'self' data:; font-src 'self'; connect-src");
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('set-cookie')).toBeNull();
    expect(await res.text()).toContain('Isi halaman.');
    expect(data.loadPage).toHaveBeenCalledWith('preview', 'beranda');
  });

  it('answers 404 for a slug that is not one of the fixed pages, without reading', async () => {
    const res = await bySlug(req('/situs/x'), slug('x'));
    expect(res.status).toBe(404);
    expect(data.loadPage).not.toHaveBeenCalled();
  });

  it('answers 404 "Segera hadir" when the page has no version, and 503 when the database fails', async () => {
    data.loadPage.mockResolvedValueOnce(null);
    expect((await bySlug(req('/situs/faq'), slug('faq'))).status).toBe(404);
    data.loadPage.mockRejectedValueOnce(new Error('down'));
    const res = await bySlug(req('/situs/faq'), slug('faq'));
    expect(res.status).toBe(503);
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('serves robots.txt as Disallow and no sitemap without SITE_URL', async () => {
    expect(await robots(req('/situs/robots.txt')).text()).toBe('User-agent: *\nDisallow: /\n');
    expect((await sitemap(req('/situs/sitemap.xml'))).status).toBe(404);
  });
});

describe('live', () => {
  beforeEach(() => {
    vi.stubEnv('SITE_MODE', 'live');
    vi.stubEnv('SITE_URL', 'https://hydromart.id');
  });

  it('caches publicly with an ETag and answers 304 to the same tag', async () => {
    const first = await home(req());
    expect(first.headers.get('cache-control')).toBe('public, max-age=300, stale-while-revalidate=86400');
    expect(first.headers.get('x-robots-tag')).toBe('noindex, nofollow'); // SITE_INDEXABLE is not set
    const etag = first.headers.get('etag') ?? '';
    expect(etag).toMatch(/^"[0-9a-f]{32}"$/);
    const again = await home(req('/situs', { 'If-None-Match': etag }));
    expect(again.status).toBe(304);
    expect(await again.text()).toBe('');
    expect((await home(req('/situs', { 'If-None-Match': `W/${etag}` }))).status).toBe(304);
    expect((await home(req('/situs', { 'If-None-Match': `"x", ${etag}` }))).status).toBe(304);
    expect((await home(req('/situs', { 'If-None-Match': '*' }))).status).toBe(304);
    expect(await (await home(req('/situs', { 'If-None-Match': '"other"' }))).text()).toContain('Isi halaman.');
  });

  it('is indexable only with SITE_INDEXABLE=1: no noindex header, robots allows, the sitemap lists the pages', async () => {
    vi.stubEnv('SITE_INDEXABLE', '1');
    expect((await home(req())).headers.get('x-robots-tag')).toBeNull();
    expect(await robots(req()).text()).toContain('Allow: /');
    const xml = await (await sitemap(req())).text();
    expect(xml).toContain('<loc>https://hydromart.id/</loc><lastmod>2026-12-01</lastmod>');
    expect(xml).toContain('<loc>https://hydromart.id/faq</loc>');
    expect(xml).not.toContain('/peluang');
  });
});
