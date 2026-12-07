// AK-5a: the font and logo routes, the new blocks (HERO, TABLE, CARDS, STEPS cards, HEADING anchors), the header and footer,
// and the rule that a bracketed placeholder never reaches a public page.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { GET as font } from '@/app/situs/font/[file]/route';
import { GET as brand } from '@/app/situs/brand/[file]/route';
import { siteChecks } from '@/lib/site/rules';

import { FONT, FONT_FILE } from './assets';
import { hasPlaceholder, parseBlocks, typedTexts, wordsProblem, blockRefs, type Block } from './blocks';
import { cssFor } from './css';
import { csp } from './respond';
import { footer, header, renderPage, resolveClaim, type RenderCtx, type SiteClaim } from './render';

afterEach(() => vi.unstubAllEnvs());

const getFont = (name: string) => font(new Request(`http://x.test/situs/font/${name}`), { params: Promise.resolve({ file: name }) });
const getLogo = (name: string) => brand(new Request(`http://x.test/situs/brand/${name}`), { params: Promise.resolve({ file: name }) });

describe('the font route', () => {
  it('serves the one woff2 under its content hash for a year, and nothing under any other name', async () => {
    vi.stubEnv('SITE_MODE', 'live');
    const res = await getFont(FONT_FILE);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('font/woff2');
    expect(res.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
    const bytes = Buffer.from(await res.arrayBuffer());
    expect(bytes.equals(FONT)).toBe(true);
    expect(FONT_FILE).toBe(`${createHash('sha256').update(bytes).digest('hex').slice(0, 16)}.woff2`);
    // The served copy is the very file the AI web loads with next/font/local.
    expect(bytes.equals(readFileSync('src/app/fonts/PlusJakartaSans-latin.woff2'))).toBe(true);
    for (const bad of ['0000000000000000.woff2', `${FONT_FILE}.js`, '..%2Fpackage.json', FONT_FILE.replace('.woff2', '')]) expect((await getFont(bad)).status, bad).toBe(404);
  });

  it('is a 404 while the site is off', async () => {
    vi.stubEnv('SITE_MODE', '');
    expect((await getFont(FONT_FILE)).status).toBe(404);
  });

  it('is named by the stylesheet and the preload, in both modes, under the mode base path', () => {
    expect(cssFor('live')).toContain(`url(/font/${FONT_FILE})`);
    expect(cssFor('preview')).toContain(`url(/situs/font/${FONT_FILE})`);
    expect(cssFor('live')).toContain('font-display:swap');
  });

  it('adds font-src self to the site policy and changes nothing else in it', () => {
    const without = csp('https://ai.example.test', 'live').replace(" font-src 'self';", '');
    expect(csp('https://ai.example.test', 'live')).toContain("img-src 'self' data:; font-src 'self'; connect-src 'self' https://ai.example.test;");
    expect(without).toBe(`default-src 'none'; style-src ${without.match(/'sha256-[^']+'/)![0]}; script-src 'self'; img-src 'self' data:; connect-src 'self' https://ai.example.test; form-action 'self'; frame-ancestors 'none'; base-uri 'none'`);
  });
});

describe('the logo route', () => {
  it('serves the two horizontal PNGs and no other name', async () => {
    vi.stubEnv('SITE_MODE', 'preview');
    for (const name of ['hydromart-horizontal.png', 'hydromart-horizontal@2x.png']) {
      const res = await getLogo(name);
      expect(res.status, name).toBe(200);
      expect(res.headers.get('content-type')).toBe('image/png');
      expect(Buffer.from(await res.arrayBuffer()).equals(readFileSync(`public/brand/${name}`))).toBe(true);
    }
    for (const bad of ['hydromart-full.png', '..%2F..%2Fpackage.json', 'x.png']) expect((await getLogo(bad)).status, bad).toBe(404);
  });
});

const claim = (over: Partial<SiteClaim> = {}): SiteClaim => ({
  id: '00000000-0000-4000-8000-000000000001', text: 'Modal paket owner Rp100 juta.', category: 'KEUANGAN', figureKey: 'paket.owner.modal',
  validFrom: '2026-12-01', validTo: null, legalState: 'CLEARED', prospectusLabel: '2026-11', prospectusIssuedOn: '2026-11-01', ...over,
});
const ctx = (blocks: Block[], over: Partial<RenderCtx> = {}, slug = 'beranda'): RenderCtx => ({
  mode: 'live', page: { slug, title: 'Beranda', metaTitle: 'Hydromart', metaDescription: 'Deskripsi.', blocks }, claims: [claim()],
  today: '2026-12-05', origin: 'https://hydromart.id', indexable: false, waNumber: '628123456789', privacyUrl: 'https://hydromart.id/privasi', termsUrl: null, contactEmail: null, ...over,
});

describe('the header', () => {
  it('shows the logo with its alt, the five links, the primary button, and a details menu with the same links for phones', () => {
    const h = header('live', 'beranda');
    expect(h).toContain('alt="HYDROMART"');
    expect(h).toContain('src="/brand/hydromart-horizontal.png"');
    expect(header('preview', 'beranda')).toContain('src="/situs/brand/hydromart-horizontal.png"');
    for (const label of ['Cara kerja', 'Paket', 'Prospektus', 'Depot kami', 'Kontak']) expect(h.match(new RegExp(`>${label}</a>`, 'g')), label).toHaveLength(2);
    expect(h).toContain('href="/depot"');
    expect(h).toContain('href="/#kontak">Jadwalkan konsultasi</a>');
    expect(h).toContain('<details class="menu"><summary>Menu</summary>');
  });
});

describe('the footer', () => {
  const base = { privacyUrl: null, contactEmail: null, mode: 'live' as const, today: '2026-12-05' };
  it('names the company and the links to the three pages; the privacy and terms links only when their URL is set (TERMS_URL on and off)', () => {
    const off = footer(base);
    expect(off).toContain('PT Indowater Air Minum');
    expect(off).toContain('Pemberi waralaba HYDROMART.');
    expect(off).toContain('Depot dikelola PT Hydromart Kelola Profesional dan mitra waralaba.');
    for (const l of ['Tentang Indowater', 'Tentang Kelola', 'FAQ']) expect(off).toContain(`>${l}</a>`);
    expect(off).not.toContain('Kebijakan privasi');
    expect(off).not.toContain('Syarat penggunaan');
    const on = footer({ ...base, privacyUrl: 'https://hydromart.id/privasi', termsUrl: 'https://hydromart.id/syarat' });
    expect(on).toContain('<a href="https://hydromart.id/privasi">Kebijakan privasi</a>');
    expect(on).toContain('<a href="https://hydromart.id/syarat">Syarat penggunaan</a>');
  });

  it('adds the STPW and the office address only from approved claims, never a placeholder', () => {
    const stpw = claim({ id: '00000000-0000-4000-8000-000000000002', text: 'STPW terdaftar.', figureKey: 'perusahaan.stpw', category: 'LEGAL', legalState: 'CLEARED' });
    expect(footer({ ...base, claims: [stpw] })).toContain('Pemberi waralaba HYDROMART. STPW terdaftar.');
    expect(footer({ ...base, claims: [] })).not.toMatch(/STPW|\[|\]/);
    // ended or not yet valid: left out
    expect(footer({ ...base, claims: [{ ...stpw, validTo: '2026-12-01' }] })).not.toContain('STPW');
    // a company fact is not legal-required: it shows with no legal review at all
    expect(footer({ ...base, claims: [{ ...stpw, category: 'LAINNYA', legalState: 'NONE' }] })).toContain('STPW terdaftar.');
    // any other legal-required claim without clearance is still left out on the live site
    const other = claim({ text: 'Modal Rp100 juta.', figureKey: 'paket.owner.modal', category: 'KEUANGAN', legalState: 'NONE' });
    expect(resolveClaim({ type: 'FIGURE', figureKey: 'paket.owner.modal' }, { claims: [other], today: '2026-12-05', mode: 'live' })).toBeNull();
  });
});

describe('the new blocks', () => {
  it('HERO renders the h1, the lead, the consult button, the WhatsApp button only with a number, and its claim line', () => {
    const hero: Block = { type: 'HERO', title: 'Buka depot', text: 'Waralaba dari Indowater.', claimId: '00000000-0000-4000-8000-000000000001' };
    const html = renderPage(ctx([hero]), '/');
    expect(html.match(/<h1>/g)).toHaveLength(1);
    expect(html).toContain('<h1>Buka depot</h1><p class="lead">Waralaba dari Indowater.</p>');
    expect(html).toContain('href="/#kontak">Jadwalkan konsultasi</a>');
    expect(html).toContain('data-wa href="https://wa.me/628123456789" rel="noopener noreferrer"><svg viewBox="0 0 24 24" aria-hidden="true"');
    expect(html).toContain('</svg>Lanjut di WhatsApp</a>');
    expect(html).toContain('<p class="angka">Modal paket owner Rp100 juta.</p>');
    expect(renderPage(ctx([hero], { waNumber: null }), '/')).not.toContain('Lanjut di WhatsApp');
    // claim missing: the line is left out, the rest stays
    const gone = renderPage(ctx([hero], { claims: [] }), '/');
    expect(gone).not.toContain('Modal paket owner');
    expect(gone).toContain('<h1>Buka depot</h1>');
    expect(renderPage(ctx([{ type: 'HERO', title: 'T', text: 'x' }]), '/')).not.toContain('class="angka"');
  });

  it('STEPS with title and text become numbered cards; plain strings still make a plain list', () => {
    const cards = renderPage(ctx([{ type: 'STEPS', items: [{ title: 'Konsultasi', text: 'Bicara.' }, 'Plain'] }]), '/');
    expect(cards).toContain('<ol class="kartu-langkah"><li class="kartu"><div><h3>Konsultasi</h3><p>Bicara.</p></div></li>');
    expect(renderPage(ctx([{ type: 'STEPS', items: ['a', 'b'] }]), '/')).toContain('<ol class="langkah"><li>a</li><li>b</li></ol>');
    expect(parseBlocks([{ type: 'STEPS', items: ['a'] }]).ok).toBe(true);
    expect(parseBlocks([{ type: 'STEPS', items: [{ title: 'a', text: 'b' }] }]).ok).toBe(true);
    expect(parseBlocks([{ type: 'STEPS', items: [{ title: 'a' }] }]).ok).toBe(false);
  });

  const TABLE: Block = { type: 'TABLE', caption: 'Paket', columns: ['Paket', 'Modal'], rows: [{ label: 'Owner', cells: [{ figureKey: 'paket.owner.modal' }] }] };

  it('TABLE fills every value cell from the registry, with the prospectus line, and stacks on phones through data-k', () => {
    const html = renderPage(ctx([TABLE]), '/');
    expect(html).toContain('<caption>Paket</caption>');
    expect(html).toContain('<th scope="row">Owner</th><td data-k="Modal">Modal paket owner Rp100 juta.</td>');
    expect(html).toContain('Angka mengikuti prospektus versi 2026-11');
    expect(cssFor('live')).toContain('td::before{content:attr(data-k)');
    expect(cssFor('live')).toContain('@media (max-width:39.99rem)');
  });

  it('TABLE leaves a missing or unapproved figure out of its cell', () => {
    for (const over of [{ claims: [] }, { claims: [claim({ legalState: 'NONE' })] }, { claims: [claim({ validTo: '2026-12-01' })] }]) {
      const html = renderPage(ctx([TABLE], over), '/');
      expect(html).not.toContain('Modal paket owner');
      expect(html).toContain('<td data-k="Modal">Belum tersedia</td>');
      expect(html).not.toContain('Angka mengikuti');
    }
    expect(renderPage(ctx([TABLE], { claims: [claim({ legalState: 'NONE' })], mode: 'preview' }), '/')).toContain('Belum ditinjau hukum');
  });

  it('TABLE parse rules: cells equal columns minus one, figure keys only, limits', () => {
    expect(parseBlocks([TABLE]).ok).toBe(true);
    const bad = (t: unknown) => expect(parseBlocks([t]).ok).toBe(false);
    bad({ ...TABLE, columns: ['Paket', 'Modal', 'Lain'] });
    bad({ ...TABLE, rows: [{ label: 'Owner', cells: [{ figureKey: 'paket.owner.modal' }, { figureKey: 'paket.owner.bep' }] }] });
    bad({ ...TABLE, rows: [{ label: 'Owner', cells: [{ figureKey: 'Rp 100 juta' }] }] });
    bad({ ...TABLE, rows: [{ label: 'Owner', cells: [{ text: 'Rp100' }] }] });
    bad({ ...TABLE, rows: [] });
    bad({ ...TABLE, columns: ['Paket'] });
    bad({ ...TABLE, extra: 1 });
    expect(blockRefs([TABLE]).figureKeys).toEqual(['paket.owner.modal']);
    expect(typedTexts([TABLE])).toEqual(['Paket', 'Paket', 'Modal', 'Owner']);
  });

  const CARDS: Block = {
    type: 'CARDS',
    items: [{ title: 'PT Indowater Air Minum', text: 'Pemilik merek.', claimId: '00000000-0000-4000-8000-000000000001' }, { title: 'Kelola', text: 'Mengelola depot.' }],
  };

  it('CARDS shows a number-bearing sentence only from its claim, and leaves it out when the claim is missing', () => {
    const html = renderPage(ctx([CARDS]), '/');
    expect(html).toContain('<article class="kartu"><h3>PT Indowater Air Minum</h3><p>Pemilik merek.</p><p class="angka">Modal paket owner Rp100 juta.</p></article>');
    expect(html).toContain('<article class="kartu"><h3>Kelola</h3><p>Mengelola depot.</p></article>');
    const gone = renderPage(ctx([CARDS], { claims: [] }), '/');
    expect(gone).not.toContain('Modal paket owner');
    expect(gone).toContain('<h3>PT Indowater Air Minum</h3><p>Pemilik merek.</p></article>');
    expect(parseBlocks([CARDS]).ok).toBe(true);
    expect(parseBlocks([{ type: 'CARDS', items: [] }]).ok).toBe(false);
    expect(parseBlocks([{ type: 'CARDS', items: Array.from({ length: 7 }, () => ({ title: 'a', text: 'b' })) }]).ok).toBe(false);
    expect(parseBlocks([{ type: 'CARDS', items: [{ title: 'a', text: 'b', claimId: 'x' }] }]).ok).toBe(false);
    expect(blockRefs([CARDS]).claimIds).toEqual(['00000000-0000-4000-8000-000000000001']);
  });

  it('HEADING anchors become section ids; sections come from level-2 headings; FAQ stays native details', () => {
    const html = renderPage(
      ctx([{ type: 'HERO', title: 'T', text: 'x' }, { type: 'HEADING', level: 2, text: 'Cara kerja', id: 'cara-kerja' }, { type: 'FAQ', items: [{ q: 'Apa?', a: 'Ini.' }] }]),
      '/',
    );
    expect(html).toContain('<section id="cara-kerja"><h2>Cara kerja</h2><details><summary>Apa?</summary>');
    expect(html.match(/<main id="isi"><section>/g)).toHaveLength(1);
    expect(parseBlocks([{ type: 'HEADING', level: 2, text: 'A', id: 'Bad Id' }]).ok).toBe(false);
  });

  it('the Beranda carries the consult form inside the last section; other pages do not', () => {
    const html = renderPage(ctx([{ type: 'HEADING', level: 2, text: 'Jadwalkan konsultasi', id: 'kontak' }, { type: 'PARAGRAPH', text: 'Isi data singkat ini.' }]), '/');
    expect(html).toMatch(/<section id="kontak"><h2>Jadwalkan konsultasi<\/h2><p>Isi data singkat ini\.<\/p><noscript>.*<form id="konsul-form"/);
    expect(html.match(/<form id="konsul-form"/g)).toHaveLength(1);
    expect(renderPage(ctx([], {}, 'depot'), '/depot')).not.toContain('<form id="konsul-form"');
  });
});

describe('placeholders never go public', () => {
  it('refuses bracketed placeholders in every new text field, in the words check and in the publish check', () => {
    expect(hasPlaceholder('STPW: [NOMOR STPW]')).toBe(true);
    expect(hasPlaceholder('[ANGKA PROSPEKTUS]')).toBe(true);
    expect(hasPlaceholder('tanpa kurung')).toBe(false);
    const fields: Block[] = [
      { type: 'HERO', title: '[ISI]', text: 'x' },
      { type: 'HERO', title: 'T', text: 'a [NOMOR STPW]' },
      { type: 'STEPS', items: [{ title: '[ISI]', text: 'x' }] },
      { type: 'STEPS', items: [{ title: 'x', text: '[ISI]' }] },
      { type: 'CARDS', items: [{ title: 'x', text: 'STPW: [NOMOR STPW]' }] },
      { type: 'TABLE', columns: ['Paket', '[ANGKA PROSPEKTUS]'], rows: [{ label: 'x', cells: [{ figureKey: 'paket.owner.modal' }] }] },
      { type: 'TABLE', columns: ['Paket', 'Modal'], rows: [{ label: '[NAMA PAKET 1]', cells: [{ figureKey: 'paket.owner.modal' }] }] },
      { type: 'LIST', items: ['dasar hukum [KONFIRMASI DASAR HUKUM]'] },
      { type: 'FAQ', items: [{ q: 'q', a: '[VERSI PROSPEKTUS]' }] },
    ];
    for (const b of fields) {
      expect(wordsProblem(typedTexts([b]), []), JSON.stringify(b)).toBe('WORDING');
      const checks = siteChecks({ title: 'T', metaTitle: 'M', metaDescription: 'D', blocks: [b] }, [{ id: 'x', text: 'ok', status: 'APPROVED', validFrom: '2026-01-01', validTo: null, figureKey: null }], '2026-12-05');
      expect(checks.wording, JSON.stringify(b)).toBe(false);
    }
    // the title, the meta and a cited claim text count too
    for (const w of [{ title: '[X]', metaTitle: 'M', metaDescription: 'D' }, { title: 'T', metaTitle: '[X]', metaDescription: 'D' }, { title: 'T', metaTitle: 'M', metaDescription: '[X]' }]) {
      expect(siteChecks({ ...w, blocks: [] }, [], '2026-12-05').wording).toBe(false);
    }
    expect(siteChecks({ title: 'T', metaTitle: 'M', metaDescription: 'D', blocks: [] }, [{ id: 'x', text: 'STPW [NOMOR STPW]', status: 'APPROVED', validFrom: '2026-01-01', validTo: null, figureKey: null }], '2026-12-05').wording).toBe(false);
  });
});
