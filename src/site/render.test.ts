import { describe, expect, it } from 'vitest';

import { brandFile, ICON_FILE } from './assets';
import { cssFor } from './css';
import { esc, footer, header, hrefTo, messagePage, renderPage, type RenderCtx } from './render';

const HOSTILE = '<img src=x onerror=alert(1)>"\'&';
const ctx = (slug: string, over: Partial<RenderCtx> = {}): RenderCtx => ({
  mode: 'live', page: { slug, title: 'Judul', metaTitle: 'Peluang | Hydromart', metaDescription: 'Paket untuk calon mitra.' },
  origin: 'https://hydromart.id', indexable: false, waNumber: '628123456789', privacyUrl: 'https://hydromart.id/privasi', contactEmail: 'halo@hydromart.id', ...over,
});

describe('escaping', () => {
  it('escapes what staff type and what the settings hold', () => {
    const html = renderPage(ctx('peluang', { page: { slug: 'peluang', title: HOSTILE, metaTitle: HOSTILE, metaDescription: HOSTILE } }), '/peluang');
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('<title>&lt;img src=x onerror=alert(1)&gt;&quot;&#39;&amp;</title>');
    expect(esc(HOSTILE)).not.toMatch(/[<>"']/);
    expect(footer({ privacyUrl: HOSTILE, termsUrl: HOSTILE, contactEmail: HOSTILE })).not.toContain('<img');
    expect(messagePage('live', HOSTILE, HOSTILE, { privacyUrl: null, contactEmail: null })).not.toContain('<img src=x');
  });
});

describe('the document', () => {
  it('has one h1, landmarks, lang id, a canonical from SITE_URL, noindex unless indexable, and no script but JSON-LD', () => {
    const html = renderPage(ctx('peluang'), '/peluang');
    expect(html.match(/<h1>/g)).toHaveLength(1);
    expect(html).toContain('<html lang="id">');
    expect(html).toContain('<link rel="canonical" href="https://hydromart.id/peluang">');
    expect(html).toContain('content="noindex,nofollow"');
    for (const mark of ['<header', '<main id="isi">', '<footer', '"@type":"Organization"']) expect(html).toContain(mark);
    expect(html.match(/<script/g)).toHaveLength(1);
    expect(html).not.toMatch(/<script[^>]* src=/);
    expect(renderPage(ctx('beranda', { indexable: true }), '/')).toContain('content="index,follow"');
    expect(renderPage(ctx('beranda', { origin: null }), '/')).not.toContain('canonical');
  });

  it('shows the H in the browser tab, and tells Google the brand, its logo and, on the front page, the name of the site', () => {
    const [home, page] = ['/', '/peluang'].map((path) => renderPage(ctx(path === '/' ? 'beranda' : 'peluang'), path));
    for (const html of [home!, page!]) {
      expect(html).toMatch(/<link rel="icon" type="image\/png" sizes="192x192" href="[^"]*\/brand\/hydromart-ikon\.png">/);
      expect(html).toContain('<a href="https://hydromart-digital.com/">Pesan air minum</a>');
    }
    const icon = brandFile(ICON_FILE)!;
    expect([icon.readUInt32BE(16), icon.readUInt32BE(20)]).toEqual([192, 192]);
    const data = (html: string) => (JSON.parse(/ld\+json">(.*?)<\/script>/.exec(html)![1]!) as { '@graph': Record<string, unknown>[] })['@graph'];
    expect(data(home!).map((x) => [x['@type'], x.name])).toEqual([['Organization', 'HYDROMART'], ['WebSite', 'HYDROMART']]);
    expect(data(page!)).toMatchObject([{ '@type': 'Organization', url: 'https://hydromart.id/', logo: 'https://hydromart.id/brand/hydromart-ikon.png' }]);
  });

  it('links under /situs in the preview and at the root on the site host', () => {
    expect(hrefTo('preview', '/')).toBe('/situs');
    expect(hrefTo('preview', '/peluang')).toBe('/situs/peluang');
    expect(hrefTo('live', '/')).toBe('/');
    expect(header('live', 'beranda')).toContain('href="/#cara-kerja"');
    expect(header('preview', 'beranda')).toContain('href="/situs#cara-kerja"');
    expect(header('live', 'depot')).toContain('aria-current="page">Depot kami');
    expect(renderPage(ctx('peluang', { mode: 'preview' }), '/peluang')).not.toMatch(/href="\/(?!situs)/);
  });

  it('shows the WhatsApp buttons only when the number exists, and the email only when it is one', () => {
    for (const slug of ['beranda', 'peluang', 'konsultasi', 'faq']) {
      expect(renderPage(ctx(slug), '/'), slug).toContain('data-wa href="https://wa.me/628123456789" rel="noopener noreferrer"');
      expect(renderPage(ctx(slug, { waNumber: null }), '/'), slug).not.toMatch(/wa\.me|Lanjut di WhatsApp<\/a>/);
    }
    for (const bad of ['bukan email', 'a@b.id?cc=x@y.id', 'a@b.id#x', 'a%40b@c.id', 'a&b@c.id', 'a@b.id c']) {
      for (const slug of ['tentang', 'kelola']) expect(renderPage(ctx(slug, { contactEmail: bad }), '/'), bad).not.toContain('mailto');
    }
  });

  it('holds the style rules: no inline style attribute, two own fonts and nothing else loaded, readable sizes, 48 px targets', () => {
    expect(renderPage(ctx('beranda'), '/')).not.toMatch(/ style=/);
    for (const mode of ['live', 'preview'] as const) {
      const css = cssFor(mode);
      expect(css.match(/url\(/g)).toHaveLength(2);
      expect(css).not.toMatch(/@import|gradient/);
      expect(css).toContain('min-height:48px');
      expect(css).toContain('prefers-reduced-motion');
      expect([...css.matchAll(/font-size:\.?(\d*\.?\d+)(rem|px)/g)].filter((m) => (m[2] === 'rem' ? Number(m[0].includes(':.') ? `0.${m[1]}` : m[1]) * 16 : Number(m[1])) < 15)).toEqual([]);
    }
  });
});

describe('the Konsultasi form', () => {
  const konsul = (over: Partial<RenderCtx> = {}) => renderPage(ctx('konsultasi', over), '/konsultasi');

  it('renders the form hidden with every field labelled and a place for its message, the honeypot out of the tab order, and the no-JavaScript copy', () => {
    const html = konsul({ script: true });
    expect(html).toContain('<form id="konsul-form" data-v="2026-11-28" novalidate hidden>');
    for (const name of ['fullName', 'phone', 'locationText', 'locationOwnership', 'capitalRange', 'startPlan', 'consent']) {
      expect(html).toContain(`id="f-${name}"`);
      expect(html).toContain(`aria-describedby="e-${name}"`);
      expect(html).toContain(`<p class="galat" id="e-${name}" hidden></p>`);
      if (name !== 'locationOwnership') expect(html).toContain(`<label for="f-${name}">`);
    }
    expect(html).toMatch(/name="kantor_url" tabindex="-1" autocomplete="off"/);
    expect(html).toContain('<noscript><p class="kabar">Formulir ini memerlukan JavaScript.');
    expect(html).toContain('<div id="konsul-tutup" hidden><h3>Formulir belum dibuka.</h3>');
    expect(html).toContain('Saya setuju Hydromart menyimpan data');
    expect(html).toContain('<option value="UNKNOWN" selected>Belum diketahui</option>');
    expect(html).toContain('<option value="UNDECIDED" selected>Belum menentukan</option>');
  });

  it('asks what the design asks: one place field, a Lokasi depot radio group, the note and the button', () => {
    const html = konsul();
    expect(html).toContain('placeholder="08xx xxxx xxxx"');
    expect(html).toContain('placeholder="Contoh: Setu, Kab. Bekasi"');
    expect(html).toContain('aria-describedby="e-locationOwnership"><legend>Lokasi depot</legend>');
    for (const v of ['OWNED', 'RENTED', 'NONE']) expect(html).toContain(`type="radio" name="locationOwnership" value="${v}"`);
    expect(html).not.toMatch(/name="(city|province)"/);
    expect(html).toContain('name="kirim">Jadwalkan konsultasi</button>');
    expect(html).toContain('Tim kami menghubungi Anda pada jam kerja, 08.00 s.d. 17.00 WIB.');
    expect(html).toContain('href="https://hydromart.id/privasi">Kebijakan privasi</a>');
  });

  it('is on the Beranda and on /konsultasi, once, and nowhere else', () => {
    for (const slug of ['beranda', 'konsultasi']) expect(renderPage(ctx(slug), '/').match(/<form /g), slug).toHaveLength(1);
    for (const slug of ['peluang', 'depot', 'galeri', 'tentang', 'kelola', 'faq']) expect(renderPage(ctx(slug), '/'), slug).not.toContain('<form ');
  });

  it('loads the one script by its hashed name from this origin, with the beacon path and the AI web origin', () => {
    expect(konsul({ script: true, aiOrigin: 'https://ai.hydromart-digital.com', mode: 'live' })).toMatch(
      /<script src="\/skrip\/[0-9a-f]{16}\.js" defer data-hit="\/_hit" data-slug="konsultasi" data-ai="https:\/\/ai\.hydromart-digital\.com"><\/script><\/body>/,
    );
    expect(konsul({ script: true, mode: 'preview' })).toContain('data-hit="/situs/_hit" data-slug="konsultasi" data-ai=""');
    expect(konsul()).not.toContain('<script src');
    // The space kept for the form is given back by the script, so it is kept only where the script is.
    expect([konsul({ script: true }), konsul()].map((h) => h.includes('class="formulir muat"'))).toEqual([true, false]);
    expect(messagePage('live', 'x', 'y', { privacyUrl: null, contactEmail: null })).not.toContain('<script src');
  });
});
