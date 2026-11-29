// @vitest-environment jsdom
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

import axe from 'axe-core';
import { afterEach, describe, expect, it, vi } from 'vitest';

import tokensB from '@/styles/hydromart-arah-b-tokens.json';

import type { Block } from '../blocks';
import { CSS, cssHashOf, cssOf, THEMES } from '../css';
import { renderPage, type RenderCtx } from '../render';
import { A } from './a';
import { B, TEAL } from './b';

// Today's stylesheet as it shipped before the design gate: the default must not move by one byte.
const A_SHA = 'da5cf706d0b1fb892312430c2884122d26a704aefb62235c1253225c7e134aae';
const sha = (s: string) => createHash('sha256').update(s).digest('hex');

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

const globals = () => {
  const css = readFileSync('src/app/globals.css', 'utf8');
  return css.slice(css.indexOf('[data-arah='));
};
const hexes = (s: string) => (s.match(/#[0-9a-f]{6}\b/gi) ?? []).map((h) => h.toLowerCase());

describe('the default direction is today, byte for byte', () => {
  it('A is the stylesheet the site shipped', () => {
    expect(sha(CSS)).toBe(A_SHA);
    expect(cssOf()).toBe(CSS);
    expect(cssOf('a')).toBe(CSS);
  });

  it('a page with no direction is the page with direction A', () => {
    const plain = renderPage(page(BODY), '/');
    expect(renderPage({ ...page(BODY), arah: 'a' }, '/')).toBe(plain);
    expect(plain).toContain(`<style>${CSS}</style>`);
  });
});

describe('direction B', () => {
  it('has its own stylesheet and hash, within the 14 KB inline budget', () => {
    expect(cssOf('b')).not.toBe(CSS);
    expect(cssHashOf('b')).not.toBe(cssHashOf('a'));
    expect(Buffer.byteLength(cssOf('b'))).toBeLessThanOrEqual(14 * 1024);
    expect(renderPage({ ...page(BODY), arah: 'b' }, '/')).toContain(`<style>${cssOf('b')}</style>`);
  });

  it('uses only colours of its token set, in the theme and in the app block of globals.css', () => {
    const palette = new Set(Object.values(tokensB.color).map((c) => c.value.toLowerCase()));
    for (const h of [...hexes(cssOf('b')), ...hexes(JSON.stringify(B)), TEAL]) expect(palette.has(h), h).toBe(true);
    expect(hexes(globals()).length).toBeGreaterThan(15);
    for (const h of hexes(globals())) expect(palette.has(h), h).toBe(true);
  });

  it('meets WCAG AA for every text and background pair the site stylesheet draws', () => {
    const text: [string, string, string][] = [
      ['body', B.ink, B.ground], ['card', B.ink, B.surface], ['sumber', B.muted, B.ground], ['kaki', B.ink, B.paper],
      ['link', B.link, B.ground], ['link on figure', B.link, B.info], ['link hover', B.hover, B.ground], ['link hover on figure', B.hover, B.info],
      ['figure', B.ink, B.info], ['button', B.onBtn, B.btn], ['button hover', B.onBtn, B.btnHover], ['secondary button', B.link, B.surface],
      ['secondary hover', B.hover, B.info], ['note', B.warn, B.warnBg], ['error', B.warn, B.ground], ['field', B.ink, B.surface], ['header link', B.link, B.paper],
      ['footer muted', B.muted, B.paper], ['summary', B.ink, B.surface],
    ];
    for (const [name, fg, bg] of text) expect(contrast(fg, bg), name).toBeGreaterThanOrEqual(4.5);
    // Not text: the focus ring and the field border need 3:1 against the page.
    expect(contrast(TEAL, B.ground)).toBeGreaterThanOrEqual(3);
    expect(contrast(B.muted, B.surface)).toBeGreaterThanOrEqual(3);
    // The teal is a mark, never a text colour.
    expect(Object.entries(B).filter(([k, v]) => ['ink', 'muted', 'link', 'hover', 'onBtn', 'warn'].includes(k) && v === TEAL)).toEqual([]);
  });

  it('meets WCAG AA for the pairs the AI web screens draw under direction B', () => {
    const v = (name: string) => new RegExp(`${name}: (#[0-9a-f]{6})`, 'i').exec(globals())![1]!;
    const [ink, t2, label, surface, paper, data, strong, info, attn, attnBg] = ['ink', 'text-2', 'label', 'surface', 'paper', 'data', 'data-strong', 'info-bg', 'attention-text', 'attention-bg'].map((n) => v(`--hm-color-${n}`)) as [string, string, string, string, string, string, string, string, string, string];
    const pairs: [string, string, string][] = [
      ['ink on page', ink, surface], ['text-2 on page', t2, surface], ['text-2 on card', t2, paper], ['label on page', label, surface], ['label on card', label, paper],
      ['link on page', data, surface], ['link on selected', data, info], ['ink on selected', ink, info], ['button label', surface, data], ['button hover', surface, strong],
      ['dark button', surface, ink], ['alert', attn, attnBg], ['chip on card', data, paper],
    ];
    for (const [name, fg, bg] of pairs) expect(contrast(fg, bg), name).toBeGreaterThanOrEqual(4.5);
  });

  it('A and B are two different complete themes', () => {
    expect(Object.keys(THEMES.b).sort()).toEqual(Object.keys(A).sort());
    expect(THEMES.a).toBe(A);
  });
});

describe('both directions render an accessible Beranda', () => {
  it.each(['a', 'b'] as const)('axe finds nothing in direction %s', async (arah) => {
    const html = renderPage({ ...page(BODY), arah }, '/');
    document.documentElement.innerHTML = html.replace(/^<!doctype html><html[^>]*>/i, '').replace(/<\/html>$/, '');
    document.documentElement.lang = 'id';
    // jsdom lays nothing out: contrast and target size are covered by the token tests above and Lighthouse in CI.
    const { violations } = await axe.run(document, { rules: { 'color-contrast': { enabled: false }, 'target-size': { enabled: false } } });
    expect(violations.map((x) => `${x.id}: ${x.help}`)).toEqual([]);
    expect(document.querySelectorAll('h1')).toHaveLength(1);
    expect(document.querySelector('style')?.textContent).toBe(cssOf(arah));
  });
});

describe('the route', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });
  const load = async () => {
    vi.resetModules();
    vi.doMock('../data', () => ({
      loadPage: async () => ({ slug: 'beranda', title: 'Beranda', metaTitle: 'Hydromart', metaDescription: 'Deskripsi.', blocks: BODY }),
      loadClaims: async () => [],
      loadSitemap: async () => [],
    }));
    return import('../respond');
  };
  const get = (mode: string, q: string, m: Awaited<ReturnType<typeof load>>) => {
    vi.stubEnv('SITE_MODE', mode);
    return m.pageResponse(new Request(`http://localhost:3000/situs${q}`), 'beranda');
  };

  it('preview with ?arah=b serves B with the style hash of B in the CSP', async () => {
    const m = await load();
    const res = await get('preview', '?arah=b', m);
    expect(res.headers.get('content-security-policy')).toContain(`style-src ${cssHashOf('b')};`);
    expect(await res.text()).toContain(`<style>${cssOf('b')}</style>`);
  });

  it.each(['', '?arah=a', '?arah=x', '?arah=B', '?arah=bb', '?arah=', '?arah=%3Cscript%3E'])('preview with %j serves A', async (q) => {
    const m = await load();
    const res = await get('preview', q, m);
    expect(res.headers.get('content-security-policy')).toContain(`style-src ${cssHashOf('a')};`);
    expect(await res.text()).toContain(`<style>${CSS}</style>`);
  });

  it('the live site ignores ?arah=b', async () => {
    const m = await load();
    const res = await get('live', '?arah=b', m);
    expect(res.headers.get('content-security-policy')).toContain(`style-src ${cssHashOf('a')};`);
    expect(await res.text()).toContain(`<style>${CSS}</style>`);
  });
});

describe('the cache tag', () => {
  it('differs between A and B in preview', async () => {
    vi.resetModules();
    vi.doMock('../data', () => ({
      loadPage: async () => ({ slug: 'beranda', title: 'Beranda', metaTitle: 'Hydromart', metaDescription: 'Deskripsi.', blocks: BODY }),
      loadClaims: async () => [],
      loadSitemap: async () => [],
    }));
    const m = await import('../respond');
    vi.stubEnv('SITE_MODE', 'preview');
    const tag = async (q: string) => (await m.pageResponse(new Request(`http://localhost:3000/situs${q}`), 'beranda')).headers.get('etag');
    const [a, b] = [await tag(''), await tag('?arah=b')];
    expect(a).toBeTruthy();
    expect(b).toBeTruthy();
    expect(a).not.toBe(b);
    vi.unstubAllEnvs();
  });
});
