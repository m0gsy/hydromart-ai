// @vitest-environment jsdom
import axe from 'axe-core';
import { describe, expect, it } from 'vitest';

import type { Block } from './blocks';
import { cssFor } from './css';
import { claimBlock, esc, faq, footer, header, hrefTo, messagePage, renderPage, resolveClaim, steps, type RenderCtx, type SiteClaim } from './render';

const HOSTILE = '<img src=x onerror=alert(1)>"\'&';
const claim = (over: Partial<SiteClaim> = {}): SiteClaim => ({
  id: '00000000-0000-4000-8000-000000000001', text: 'Modal paket owner Rp100 juta.', category: 'KEUANGAN', figureKey: 'paket.owner.modal',
  validFrom: '2026-12-01', validTo: null, legalState: 'CLEARED', prospectusLabel: '2026-11', prospectusIssuedOn: '2026-11-01', ...over,
});
const ctx = (blocks: Block[], over: Partial<RenderCtx> = {}): RenderCtx => ({
  mode: 'live', page: { slug: 'peluang', title: 'Peluang', metaTitle: 'Peluang | Hydromart', metaDescription: 'Paket untuk calon mitra.', blocks }, claims: [claim()],
  today: '2026-12-05', origin: 'https://hydromart.id', indexable: false, waNumber: '628123456789', privacyUrl: 'https://hydromart.id/privasi', contactEmail: 'halo@hydromart.id', ...over,
});
const FIG: Block = { type: 'FIGURE', figureKey: 'paket.owner.modal' };

describe('escaping', () => {
  it('escapes every person-typed string', () => {
    const html = renderPage(ctx([{ type: 'PARAGRAPH', text: HOSTILE }, { type: 'HEADING', level: 2, text: HOSTILE }, { type: 'LIST', items: [HOSTILE] }]), '/peluang');
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;&quot;&#39;&amp;');
    expect(esc(HOSTILE)).not.toMatch(/[<>"']/);
    expect(faq([{ q: HOSTILE, a: HOSTILE }])).not.toContain('<img');
    expect(steps([HOSTILE])).not.toContain('<img');
    expect(steps([{ title: HOSTILE, text: HOSTILE }])).not.toContain('<img');
    expect(footer({ privacyUrl: HOSTILE, contactEmail: HOSTILE })).not.toContain('<img');
    expect(messagePage('live', HOSTILE, HOSTILE, { privacyUrl: null, contactEmail: null })).not.toContain('<img src=x');
  });

  it('turns line breaks of a paragraph into br and nothing else', () => {
    expect(renderPage(ctx([{ type: 'PARAGRAPH', text: 'a\nb' }]), '/')).toContain('<p>a<br>b</p>');
  });
});

describe('claims and figures', () => {
  it('renders the registry sentence verbatim with the prospectus line', () => {
    const html = renderPage(ctx([FIG]), '/peluang');
    expect(html).toContain('<p class="angka">Modal paket owner Rp100 juta.</p>');
    expect(html).toContain('Angka mengikuti prospektus versi 2026-11, berlaku sejak Minggu, 1 November 2026. Bukan jaminan hasil; hasil tiap depot berbeda.');
  });

  it('leaves out a claim that ended, has not started, or is gone (a missing number is safer than a wrong one)', () => {
    for (const c of [claim({ validTo: '2026-12-04' }), claim({ validFrom: '2026-12-06' })]) {
      const html = renderPage(ctx([FIG], { claims: [c] }), '/peluang');
      expect(html).not.toContain('Rp100');
      expect(html).not.toContain('Angka mengikuti');
    }
    expect(renderPage(ctx([FIG], { claims: [] }), '/peluang')).not.toContain('Rp100');
  });

  it('leaves out a legal-required claim without a clearance on the live site, and notes it in the preview', () => {
    for (const legalState of ['NONE', 'CHANGES', 'NOT_CLEARED', 'EXPIRED']) {
      const c = claim({ legalState });
      expect(renderPage(ctx([FIG], { claims: [c] }), '/peluang')).not.toContain('Rp100');
      const preview = renderPage(ctx([FIG], { claims: [c], mode: 'preview' }), '/peluang');
      expect(preview).toContain('Rp100');
      expect(preview).toContain('Belum ditinjau hukum');
    }
    const plain = claim({ category: 'PRODUK', figureKey: null, legalState: 'NONE', text: 'Depot buka setiap hari.' });
    expect(resolveClaim({ type: 'CLAIM', claimId: plain.id }, { claims: [plain], today: '2026-12-05', mode: 'live' })?.note).toBe(false);
  });

  it('shows a legal-required claim the owner accepted the risk of (SITE_RISK) on the live site, without the preview note', () => {
    const c = claim({ legalState: 'SITE_RISK' });
    expect(renderPage(ctx([FIG], { claims: [c] }), '/peluang')).toContain('Rp100');
    const preview = renderPage(ctx([FIG], { claims: [c], mode: 'preview' }), '/peluang');
    expect(preview).toContain('Rp100');
    expect(preview).not.toContain('Belum ditinjau hukum');
  });

  it('shows the assumption label as the claim says it', () => {
    const c = claim({ text: 'Asumsi HQ: balik modal dalam 30 bulan.', category: 'KEUANGAN' });
    expect(claimBlock(c, false)).toContain('Asumsi HQ: balik modal');
  });
});

describe('the document', () => {
  it('has one h1, landmarks, lang id, a canonical from SITE_URL, noindex unless indexable, and no script but JSON-LD', () => {
    const html = renderPage(ctx([{ type: 'CTA', kind: 'KONSULTASI' }]), '/peluang');
    expect(html.match(/<h1>/g)).toHaveLength(1);
    expect(html).toContain('<html lang="id">');
    expect(html).toContain('<link rel="canonical" href="https://hydromart.id/peluang">');
    expect(html).toContain('content="noindex,nofollow"');
    expect(html).toContain('<header');
    expect(html).toContain('<main id="isi">');
    expect(html).toContain('<footer');
    expect(html.match(/<script/g)).toHaveLength(1);
    expect(html).toContain('"@type":"Organization"');
    expect(html).not.toMatch(/<script[^>]* src=/);
    expect(renderPage(ctx([], { indexable: true }), '/')).toContain('content="index,follow"');
    expect(renderPage(ctx([], { origin: null }), '/')).not.toContain('canonical');
  });

  it('links under /situs in the preview and at the root on the site host', () => {
    expect(hrefTo('preview', '/')).toBe('/situs');
    expect(hrefTo('preview', '/peluang')).toBe('/situs/peluang');
    expect(hrefTo('live', '/')).toBe('/');
    expect(header('live', 'beranda')).toContain('href="/#cara-kerja"');
    expect(header('preview', 'beranda')).toContain('href="/situs#cara-kerja"');
    expect(header('live', 'depot')).toContain('aria-current="page">Depot kami');
  });

  it('shows the WhatsApp button only when the number exists, and the footer links only when configured', () => {
    expect(renderPage(ctx([{ type: 'CTA', kind: 'WA' }]), '/')).toContain('href="https://wa.me/628123456789"');
    expect(renderPage(ctx([{ type: 'CTA', kind: 'WA' }], { waNumber: null }), '/')).not.toContain('wa.me');
    expect(footer({ privacyUrl: null, contactEmail: null })).not.toMatch(/Kebijakan privasi|Syarat penggunaan|Kontak:/);
    for (const bad of ['bukan email', 'a@b.id?cc=x@y.id', 'a@b.id#x', 'a%40b@c.id', 'a&b@c.id', 'a@b.id c']) expect(footer({ privacyUrl: null, contactEmail: bad }), bad).not.toContain('mailto');
  });

  it('holds the style tokens: no image, no web font, no inline style attribute, a mobile target size', () => {
    const html = renderPage(ctx([]), '/');
    expect(html).not.toMatch(/<svg|style=/);
    expect(html.match(/<img /g)).toHaveLength(1);
    for (const mode of ['live', 'preview'] as const) {
      const css = cssFor(mode);
      expect(css.match(/url\(/g)).toHaveLength(1);
      expect(css).toContain('font-display:swap');
      expect(css).not.toMatch(/@import|gradient|shadow/);
      expect(css).toContain('min-height:48px');
      expect(css).toContain('prefers-reduced-motion');
      expect([...css.matchAll(/font-size:\.?(\d*\.?\d+)(rem|px)/g)].filter((m) => (m[2] === 'rem' ? Number(`0${m[1]}`) * 16 : Number(m[1])) < 14)).toEqual([]);
    }
  });

  it('has nothing axe-core reports on every block type', async () => {
    const blocks: Block[] = [
      { type: 'HEADING', level: 2, text: 'Bagaimana prosesnya' },
      { type: 'PARAGRAPH', text: 'Isi.' },
      { type: 'LIST', items: ['a'] },
      { type: 'FAQ', items: [{ q: 'Apa?', a: 'Ini.' }] },
      FIG,
      { type: 'CTA', kind: 'KONSULTASI' },
      { type: 'CTA', kind: 'PELUANG' },
      { type: 'CTA', kind: 'WA' },
      { type: 'STEPS', items: ['Satu', 'Dua'] },
    ];
    document.documentElement.innerHTML = renderPage(ctx(blocks), '/peluang').replace(/^<!doctype html><html[^>]*>/, '').replace(/<\/html>$/, '');
    document.documentElement.lang = 'id';
    const { violations } = await axe.run(document, { rules: { 'color-contrast': { enabled: false }, 'target-size': { enabled: false } } });
    expect(violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  });
});

describe('the Konsultasi form (S3)', () => {
  const konsul = (over: Partial<RenderCtx> = {}) => {
    const c = ctx([{ type: 'CTA', kind: 'WA' }], over);
    return renderPage({ ...c, page: { ...c.page, slug: 'konsultasi' } }, '/konsultasi');
  };

  it('renders the form hidden with every field labelled, the honeypot out of the tab order, and the no-JavaScript copy', () => {
    const html = konsul({ script: true });
    expect(html).toContain('<form id="konsul-form" data-v="2026-11-28" novalidate hidden>');
    for (const name of ['fullName', 'phone', 'locationText', 'locationOwnership', 'capitalRange', 'startPlan', 'consent']) {
      expect(html).toContain(`<label`);
      expect(html).toContain(`id="f-${name}"`);
      expect(html).toContain(`id="e-${name}" hidden`);
    }
    expect(html).toMatch(/name="kantor_url" tabindex="-1" autocomplete="off"/);
    expect(html).toContain('<noscript><p class="catatan">Formulir ini memerlukan JavaScript.');
    expect(html).toContain('<div id="konsul-tutup" hidden><h3>Formulir belum dibuka.</h3>');
    expect(html).toContain('Saya setuju Hydromart menyimpan data');
    expect(html).toContain('<option value="UNKNOWN" selected>Belum diketahui</option>');
  });

  it('asks the combined form of the design: one place field, a Lokasi depot radio group, no Kota/Provinsi, the note and the buttons', () => {
    const html = konsul({ script: true });
    expect(html).toContain('placeholder="08xx xxxx xxxx"');
    expect(html).toContain('placeholder="Contoh: Setu, Kab. Bekasi"');
    expect(html).toContain(`aria-describedby="e-locationOwnership"><legend>Lokasi depot</legend>`);
    for (const v of ['OWNED', 'RENTED', 'NONE']) expect(html).toContain(`type="radio" name="locationOwnership" value="${v}"`);
    expect(html).not.toContain('name="city"');
    expect(html).not.toContain('name="province"');
    expect(html).toContain('name="kirim">Jadwalkan konsultasi</button>');
    expect(html).toContain('>Lanjut di WhatsApp</a>');
    expect(konsul({ waNumber: null })).not.toContain('Lanjut di WhatsApp');
    expect(html).toContain('Tim kami menghubungi Anda pada jam kerja, 08.00 s.d. 17.00 WIB.');
  });

  it('keeps the WhatsApp button outside the form, and only the Konsultasi page has the form', () => {
    const html = konsul({ script: true });
    expect(html.indexOf('</form>')).toBeLessThan(html.lastIndexOf('data-wa'));
    expect(konsul({ waNumber: null })).not.toContain('wa.me');
    expect(renderPage(ctx([]), '/peluang')).not.toContain('<form id="konsul-form"');
  });

  it('loads the one script by its hashed name from this origin, with the beacon path and the AI web origin', () => {
    expect(konsul({ script: true, aiOrigin: 'https://ai.hydromart-digital.com', mode: 'live' })).toMatch(
      /<script src="\/skrip\/[0-9a-f]{16}\.js" defer data-hit="\/_hit" data-slug="konsultasi" data-ai="https:\/\/ai\.hydromart-digital\.com"><\/script><\/body>/,
    );
    expect(konsul({ script: true, mode: 'preview' })).toContain('data-hit="/situs/_hit" data-slug="konsultasi" data-ai=""');
    expect(konsul()).not.toContain('<script src');
    expect(messagePage('live', 'x', 'y', { privacyUrl: null, contactEmail: null })).not.toContain('<script src');
  });

  it('has nothing axe-core reports on the form page', async () => {
    document.documentElement.innerHTML = konsul({ script: true }).replace(/^<!doctype html><html[^>]*>/, '').replace(/<\/html>$/, '');
    document.documentElement.lang = 'id';
    document.getElementById('konsul-form')!.removeAttribute('hidden');
    const { violations } = await axe.run(document, { rules: { 'color-contrast': { enabled: false }, 'target-size': { enabled: false } } });
    expect(violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  });
});
