// @vitest-environment jsdom
import { readFileSync } from 'node:fs';

import axe from 'axe-core';
import { afterEach, describe, expect, it, vi } from 'vitest';

import tokens from '@/styles/hydromart-tokens.json';

import type { Block } from './blocks';
import { CSS, CSS_HASH, cssFor, cssHashFor } from './css';
import { renderPage, type RenderCtx } from './render';
import { BRAND, THEME as B } from './theme';

const lum = (hex: string) => {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
};
const contrast = (a: string, b: string) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);

const page = (blocks: Block[]): RenderCtx => ({
  mode: 'preview', page: { slug: 'beranda', title: 'Beranda', metaTitle: 'Hydromart', metaDescription: 'Deskripsi.', blocks }, claims: [],
  today: '2026-12-05', origin: null, indexable: false, waNumber: '628123456789', privacyUrl: 'https://hydromart.id/privasi', contactEmail: 'halo@hydromart.id',
});
const BODY: Block[] = [
  { type: 'HEADING', level: 2, text: 'Mulai dari satu depot' },
  { type: 'PARAGRAPH', text: 'Isi halaman.' },
  { type: 'FAQ', items: [{ q: 'Apa itu Hydromart?', a: 'Merek air isi ulang.' }] },
  { type: 'CTA', kind: 'KONSULTASI' },
  { type: 'CTA', kind: 'PELUANG' },
];

const globals = () => readFileSync('src/styles/hydromart-tokens.css', 'utf8');
const hexes = (s: string) => (s.match(/#[0-9a-f]{6}\b/gi) ?? []).map((h) => h.toLowerCase());

describe('the stylesheet', () => {
  it('is inlined in the page and hashed for the CSP', () => {
    expect(renderPage({ ...page(BODY), mode: 'live' }, '/')).toContain(`<style>${CSS}</style>`);
    expect(renderPage(page(BODY), '/')).toContain(`<style>${cssFor('preview')}</style>`);
    expect(cssHashFor('live')).toBe(CSS_HASH);
    expect(cssHashFor('preview')).not.toBe(CSS_HASH);
    expect(CSS_HASH).toMatch(/^'sha256-/);
  });
  it('stays within the 14 KB inline budget', () => {
    expect(Buffer.byteLength(CSS)).toBeLessThanOrEqual(14 * 1024);
  });

  it('uses only colours of its token set, in the theme and in the app token file', () => {
    const palette = new Set(Object.values(tokens.color).map((c) => c.value).concat(tokens.sequential).map((h) => h.toLowerCase()));
    for (const h of [...hexes(CSS), ...hexes(JSON.stringify(B)), BRAND]) expect(palette.has(h), h).toBe(true);
    expect(hexes(globals()).length).toBeGreaterThan(15);
    for (const h of hexes(globals())) expect(palette.has(h), h).toBe(true);
  });

  it('meets WCAG AA for every text and background pair the site stylesheet draws', () => {
    const text: [string, string, string][] = [
      ['body', B.ink, B.ground], ['card', B.ink, B.surface], ['sumber', B.muted, B.ground], ['footer', B.paper, B.ink], ['footer text', B.rule, B.ink],
      ['link', B.link, B.ground], ['link on figure', B.link, B.info], ['link hover', B.hover, B.ground], ['link hover on figure', B.hover, B.info],
      ['figure', B.ink, B.info], ['button', B.onBtn, B.btn], ['button hover', B.onBtn, B.btnHover], ['secondary button', B.ink, B.surface],
      ['secondary hover', B.ink, B.info], ['lead', B.muted, B.surface], ['lead on grey', B.muted, B.ground], ['note', B.warn, B.warnBg], ['error', B.warn, B.ground], ['field', B.ink, B.surface], ['header link', B.ink, B.paper], ['summary', B.ink, B.surface],
    ];
    for (const [name, fg, bg] of text) expect(contrast(fg, bg), name).toBeGreaterThanOrEqual(4.5);
    // Not text: the focus ring and the field border need 3:1 against the page.
    expect(contrast(BRAND, B.ground)).toBeGreaterThanOrEqual(3);
    expect(contrast(B.muted, B.surface)).toBeGreaterThanOrEqual(3);
    // The blue mark is not a text colour of the site (links use the darker accent).
    expect(Object.entries(B).filter(([k, v]) => ['ink', 'muted', 'link', 'hover', 'onBtn', 'warn'].includes(k) && v === BRAND)).toEqual([]);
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

describe('the Beranda is accessible', () => {
  it('axe finds nothing', async () => {
    const html = renderPage(page(BODY), '/');
    document.documentElement.innerHTML = html.replace(/^<!doctype html><html[^>]*>/i, '').replace(/<\/html>$/, '');
    document.documentElement.lang = 'id';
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
      loadPage: async () => ({ slug: 'beranda', title: 'Beranda', metaTitle: 'Hydromart', metaDescription: 'Deskripsi.', blocks: BODY }),
      loadClaims: async () => [],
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
      loadPage: async () => ({ slug: 'beranda', title: 'Beranda', metaTitle: 'Hydromart', metaDescription: 'Deskripsi.', blocks: BODY }),
      loadClaims: async () => [],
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
