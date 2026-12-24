// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';

import axe from 'axe-core';
import { afterEach, describe, expect, it, vi } from 'vitest';

import tokens from '@/styles/hydromart-tokens.json';

import { CSS, CSS_HASH, cssFor, cssHashFor } from './css';
import { PAGES } from './pages';
import { renderPage, type RenderCtx } from './render';
import { THEME as B } from './theme';

const lum = (hex: string) => {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
};
const contrast = (a: string, b: string) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);

const page = (over: Partial<RenderCtx> = {}): RenderCtx => ({
  mode: 'preview', page: { slug: 'beranda', title: 'Beranda', metaTitle: 'Hydromart', metaDescription: 'Deskripsi.' },
  origin: null, indexable: false, waNumber: '628123456789', privacyUrl: 'https://hydromart.id/privasi', contactEmail: 'halo@hydromart.id', ...over,
});

const globals = () => readFileSync('src/styles/hydromart-tokens.css', 'utf8');
const hexes = (s: string) => (s.match(/#[0-9a-f]{6}\b/gi) ?? []).map((h) => h.toLowerCase());

describe('the stylesheet', () => {
  it('is inlined in the page and hashed for the CSP', () => {
    expect(renderPage(page({ mode: 'live' }), '/')).toContain(`<style>${CSS}</style>`);
    expect(renderPage(page(), '/')).toContain(`<style>${cssFor('preview')}</style>`);
    expect(cssHashFor('live')).toBe(CSS_HASH);
    expect(cssHashFor('preview')).not.toBe(CSS_HASH);
    expect(CSS_HASH).toMatch(/^'sha256-/);
  });
  it('stays within its inline budget: eight drawn pages in one sheet, 8 KB on the wire', () => {
    expect(Buffer.byteLength(CSS)).toBeLessThanOrEqual(30 * 1024);
    expect(gzipSync(CSS).byteLength).toBeLessThanOrEqual(8 * 1024);
  });

  it('uses only the colours of its token group, and the app token file only those of the app', () => {
    const site = new Set(Object.values(B).map((h) => h.toLowerCase()));
    const used = (CSS.match(/#[0-9a-f]{3,8}\b/gi) ?? []).map((h) => h.toLowerCase());
    expect(used.length).toBeGreaterThan(50);
    for (const h of used) expect(site.has(h), h).toBe(true);
    const app = new Set(Object.values(tokens.color).map((x) => x.value).concat(tokens.sequential).map((h) => h.toLowerCase()));
    expect(hexes(globals()).length).toBeGreaterThan(15);
    for (const h of hexes(globals())) expect(app.has(h), h).toBe(true);
  });

  it('meets WCAG AA for every text and background pair the site stylesheet draws', () => {
    const text: [string, string, string][] = [
      ['body', B.ink, B.page], ['heading', B.navy, B.page], ['heading on soft', B.navy, B.soft], ['heading on mint', B.navy, B.mint],
      ['second text on page', B.text2, B.page], ['second text on card', B.text2, B.paper], ['third text on soft', B.text3, B.soft], ['third text on soft2', B.text3, B.soft2],
      ['link', B.blue, B.page], ['link on soft', B.blue, B.soft], ['link on card', B.blue, B.paper], ['link hover', B.navy, B.page],
      ['hero', B.paper, B.blue], ['hero lead', B.onBlue, B.blue], ['STPW line', B.paper, B.badge], ['navy card', B.onNavy, B.navy], ['price on navy', B.green, B.navy],
      ['green button', B.navy, B.green], ['blue button', B.paper, B.blue], ['green text on card', B.greenText, B.paper], ['green text on mint', B.greenText, B.mint],
      ['photo label', B.text3, B.photo1], ['photo label 2', B.text3, B.photo2], ['photo label 3', B.text3, B.photo3],
      ['Bekasi', B.paper, B.navy], ['Tangerang', B.paper, B.blue2], ['Bogor', B.navy, B.blue3], ['Depok', B.navy, B.blue4], ['Sragen', B.navy, B.blue5],
      ['field', B.ink, B.paper], ['placeholder', B.placeholder, B.paper], ['field message', B.error, B.paper],
    ];
    for (const [name, fg, bg] of text) expect(contrast(fg, bg), name).toBeGreaterThanOrEqual(4.5);
    // Large bold text (24 px and up) and what is not text (a field border, the focus ring) need 3:1. The ring is amber
    // with a navy band inside it: one of the two stands out on every ground.
    const large: [string, string, string][] = [['green line of the hero', B.green, B.blue], ['last step', B.paper, B.step], ['field border', B.field, B.paper], ['wrong field border', B.error, B.paper]];
    for (const [name, fg, bg] of large) expect(contrast(fg, bg), name).toBeGreaterThanOrEqual(3);
    for (const ground of [B.page, B.paper, B.soft, B.mint, B.blue, B.navy]) expect(Math.max(contrast(B.focus, ground), contrast(B.navy, ground)), ground).toBeGreaterThanOrEqual(3);
  });

  it('meets WCAG AA for the pairs the AI web screens draw ', () => {
    const v = (name: string) => new RegExp(`${name}: (#[0-9a-f]{6})`, 'i').exec(globals())![1]!;
    const [ink, t2, label, surface, paper, data, strong, info, attn, attnBg, accent, fill] = ['ink', 'text-2', 'label', 'surface', 'paper', 'data', 'data-strong', 'info-bg', 'attention-text', 'attention-bg', 'accent', 'attention-fill'].map((n) => v(`--hm-color-${n}`)) as [string, string, string, string, string, string, string, string, string, string, string, string];
    const pairs: [string, string, string][] = [
      ['ink on page', ink, surface], ['text-2 on page', t2, surface], ['text-2 on card', t2, paper], ['label on page', label, surface], ['label on card', label, paper],
      ['link on page', data, surface], ['link on selected', data, info], ['ink on selected', ink, info], ['button label', surface, data], ['button hover', surface, strong],
      ['dark button', surface, ink], ['alert', attn, attnBg], ['chip on card', data, paper],
      ['accent link on page', accent, surface], ['accent link on card', accent, paper], ['accent on selected', accent, info],
    ];
    for (const [name, fg, bg] of pairs) expect(contrast(fg, bg), name).toBeGreaterThanOrEqual(4.5);
    // attention-fill is a chart colour only, never a text colour: text uses attention-text, which differs.
    expect(fill).not.toBe(attn);
    expect(contrast(fill, paper)).toBeGreaterThanOrEqual(3);
  });
});

describe('the pages are accessible', () => {
  it.each(PAGES.map((p) => [p.slug, p.path]))('axe finds nothing on %s', async (slug, path) => {
    const html = renderPage(page({ page: { slug, title: slug, metaTitle: 'Hydromart', metaDescription: 'Deskripsi.' } }), path);
    document.documentElement.innerHTML = html.replace(/^<!doctype html><html[^>]*>/i, '').replace(/<\/html>$/, '');
    document.documentElement.lang = 'id';
    document.getElementById('konsul-form')?.removeAttribute('hidden');
    // jsdom lays nothing out: contrast and target size are covered by the token tests above and Lighthouse in CI.
    const { violations } = await axe.run(document, { rules: { 'color-contrast': { enabled: false }, 'target-size': { enabled: false } } });
    expect(violations.map((x) => `${x.id}: ${x.help}`)).toEqual([]);
    expect(document.querySelectorAll('h1')).toHaveLength(1);
    expect(document.querySelector('style')?.textContent).toBe(cssFor('preview'));
  });
});

describe('the route', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });
  const load = async () => {
    vi.resetModules();
    vi.doMock('./data', () => ({
      loadPage: async () => ({ slug: 'beranda', title: 'Beranda', metaTitle: 'Hydromart', metaDescription: 'Deskripsi.' }),
      loadSitemap: async () => [],
    }));
    return import('./respond');
  };
  const get = (mode: string, q: string, m: Awaited<ReturnType<typeof load>>) => {
    vi.stubEnv('SITE_MODE', mode);
    return m.pageResponse(new Request(`http://localhost:3000/situs${q}`), 'beranda');
  };

  it.each(['preview', 'live'])('%s serves the one stylesheet with its hash in the CSP and ignores ?arah', async (mode) => {
    const m = await load();
    for (const q of ['', '?arah=b', '?arah=a']) {
      const res = await get(mode, q, m);
      expect(res.headers.get('content-security-policy')).toContain(`style-src ${cssHashFor(mode as 'live' | 'preview')};`);
      expect(await res.text()).toContain(`<style>${cssFor(mode as 'live' | 'preview')}</style>`);
    }
  });
});

describe('the cache tag', () => {
  it('is the same with and without ?arah', async () => {
    vi.resetModules();
    vi.doMock('./data', () => ({
      loadPage: async () => ({ slug: 'beranda', title: 'Beranda', metaTitle: 'Hydromart', metaDescription: 'Deskripsi.' }),
      loadSitemap: async () => [],
    }));
    const m = await import('./respond');
    vi.stubEnv('SITE_MODE', 'preview');
    const tag = async (q: string) => (await m.pageResponse(new Request(`http://localhost:3000/situs${q}`), 'beranda')).headers.get('etag');
    const [a, b] = [await tag(''), await tag('?arah=b')];
    expect(a).toBeTruthy();
    expect(b).toBe(a);
    vi.unstubAllEnvs();
  });
});
