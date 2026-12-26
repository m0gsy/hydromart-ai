// The font and logo routes, the header and the footer of the site, and the rules for the blocks and words staff type.
import { createHash } from 'node:crypto';
import { closeSync, openSync, readFileSync } from 'node:fs';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { GET as font } from '@/app/situs/font/[file]/route';
import { GET as brand } from '@/app/situs/brand/[file]/route';
import { siteChecks } from '@/lib/site/rules';

import { DISPLAY_FONT, TEXT_FONT } from './assets';
import { hasPlaceholder, parseBlocks, typedTexts, wordsProblem, blockRefs, type Block } from './blocks';
import { perusahaan, proposalPdf } from './content';
import { cssFor } from './css';
import { photo } from './parts';
import { PHOTOS, VIDEOS } from './photos';
import { footer, header } from './render';
import { brandResponse, csp } from './respond';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

const getFont = (name: string) => font(new Request(`http://x.test/situs/font/${name}`), { params: Promise.resolve({ file: name }) });
const getLogo = (name: string) => brand(new Request(`http://x.test/situs/brand/${name}`), { params: Promise.resolve({ file: name }) });

describe('the font route', () => {
  it.each([
    ['BricolageGrotesque-800-latin.woff2', DISPLAY_FONT],
    ['SourceSans3-latin.woff2', TEXT_FONT],
  ])('serves %s under its content hash for a year, and nothing under any other name', async (name, font) => {
    vi.stubEnv('SITE_MODE', 'live');
    const res = await getFont(font.file);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('font/woff2');
    expect(res.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
    const bytes = Buffer.from(await res.arrayBuffer());
    expect(bytes.equals(readFileSync(`public/brand/${name}`))).toBe(true);
    expect(font.file).toBe(`${createHash('sha256').update(bytes).digest('hex').slice(0, 16)}.woff2`);
    for (const bad of ['0000000000000000.woff2', `${font.file}.js`, '..%2Fpackage.json', font.file.replace('.woff2', '')]) expect((await getFont(bad)).status, bad).toBe(404);
  });

  it('is a 404 while the site is off', async () => {
    vi.stubEnv('SITE_MODE', '');
    expect((await getFont(TEXT_FONT.file)).status).toBe(404);
  });

  it('is named by the stylesheet in both modes, under the mode base path', () => {
    for (const { file } of [DISPLAY_FONT, TEXT_FONT]) {
      expect(cssFor('live')).toContain(`url(/font/${file})`);
      expect(cssFor('preview')).toContain(`url(/situs/font/${file})`);
    }
    expect(cssFor('live').match(/font-display:swap/g)).toHaveLength(2);
  });

  it('adds media-src and font-src self to the site policy and changes nothing else in it', () => {
    const without = csp('https://ai.example.test', 'live').replace(" media-src 'self'; font-src 'self';", '');
    expect(csp('https://ai.example.test', 'live')).toContain("img-src 'self' data:; media-src 'self'; font-src 'self'; connect-src 'self' https://ai.example.test;");
    expect(without).toBe(`default-src 'none'; style-src ${without.match(/'sha256-[^']+'/)![0]}; script-src 'self'; img-src 'self' data:; connect-src 'self' https://ai.example.test; form-action 'self'; frame-ancestors 'none'; base-uri 'none'`);
  });
});

describe('the logo and photo route', () => {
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

  it('serves every photo as WebP, at the size its <img> announces', async () => {
    vi.stubEnv('SITE_MODE', 'preview');
    for (const { file, w, h } of Object.values(PHOTOS)) {
      const res = await getLogo(file);
      expect(res.status, file).toBe(200);
      expect(res.headers.get('content-type'), file).toBe('image/webp');
      const bytes = Buffer.from(await res.arrayBuffer());
      expect(bytes.toString('latin1', 8, 16), file).toBe('WEBPVP8 ');
      expect([bytes.readUInt16LE(26) & 0x3fff, bytes.readUInt16LE(28) & 0x3fff], file).toEqual([w, h]);
    }
  });

  it('serves every clip as MP4 without sound, with its poster, whole or the part a player asks for', async () => {
    vi.stubEnv('SITE_MODE', 'preview');
    for (const { name } of VIDEOS) {
      const poster = Buffer.from(await (await getLogo(`video-${name}.webp`)).arrayBuffer());
      expect([poster.readUInt16LE(26) & 0x3fff, poster.readUInt16LE(28) & 0x3fff], name).toEqual([360, 640]);
      const bytes = readFileSync(`public/brand/video-${name}.mp4`);
      expect([bytes.includes('vide'), bytes.includes('soun')], name).toEqual([true, false]);
    }
    const file = `video-${VIDEOS[0].name}.mp4`, all = readFileSync(`public/brand/${file}`), n = all.length;
    const get = async (range: string | null) => {
      const res = brandResponse(file, range);
      return [res.status, res.headers.get('content-range'), res.headers.get('content-length'), Buffer.from(await res.arrayBuffer())] as const;
    };
    const whole = await get(null);
    expect([whole[0], whole[1], whole[2], whole[3].equals(all)]).toEqual([200, null, String(n), true]);
    expect(await get('bytes=0-1')).toEqual([206, `bytes 0-1/${n}`, '2', all.subarray(0, 2)]);
    expect(await get(`bytes=${n - 3}-`)).toEqual([206, `bytes ${n - 3}-${n - 1}/${n}`, '3', all.subarray(n - 3)]);
    expect(await get('bytes=-4')).toEqual([206, `bytes ${n - 4}-${n - 1}/${n}`, '4', all.subarray(n - 4)]);
    expect((await get(`bytes=5-${n + 99}`)).slice(0, 2)).toEqual([206, `bytes 5-${n - 1}/${n}`]);
    expect((await get(`bytes=${n}-`)).slice(0, 2)).toEqual([416, `bytes */${n}`]);
    expect((await get('bytes=0-1,4-5'))[0]).toBe(200);
    // An answer nobody reads (HEAD) leaves no file open: the next free descriptor stays the same.
    const free = () => {
      const fd = openSync('package.json', 'r');
      closeSync(fd);
      return fd;
    };
    const before = free();
    for (let i = 0; i < 20; i++) brandResponse(file);
    await new Promise((done) => setTimeout(done, 50));
    expect(free()).toBe(before);
    vi.stubEnv('SITE_MODE', '');
    expect(brandResponse(file).status).toBe(404);
  });

  it('serves the proposal of /peluang as a PDF to download', async () => {
    vi.stubEnv('SITE_MODE', 'preview');
    if (!proposalPdf) return;
    const res = await getLogo(proposalPdf);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/pdf');
    expect(res.headers.get('content-disposition')).toBe(`attachment; filename="${proposalPdf}"`);
    expect(Buffer.from(await res.arrayBuffer()).toString('latin1', 0, 5)).toBe('%PDF-');
  });

  it('gives the proposal without the promo at the same address from 1 January 2027 WIB', async () => {
    vi.stubEnv('SITE_MODE', 'live');
    const same = async (file: string) => Buffer.from(await (await getLogo('proposal-paket-owner.pdf')).arrayBuffer()).equals(readFileSync(`public/brand/${file}`));
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-31T23:59:59+07:00') });
    expect(await same('proposal-paket-owner.pdf')).toBe(true);
    vi.setSystemTime(new Date('2027-01-01T00:00:00+07:00'));
    expect(await same('proposal-paket-owner-2027.pdf')).toBe(true);
    expect((await getLogo('proposal-paket-owner.pdf')).headers.get('cache-control')).toBe('public, max-age=300');
  });

  it('draws the photo from the path of its mode, and nothing for one that has not arrived', () => {
    expect(photo({ mode: 'live' }, 'depot', 'f0', true)).toContain('src="/brand/foto-depot.webp" width="1600" height="1000" alt="Depot HYDROMART tampak depan');
    expect(photo({ mode: 'preview' }, 'depot', 'f0')).toMatch(/src="\/situs\/brand\/foto-depot\.webp".* loading="lazy"/);
    expect(photo({ mode: 'live' }, 'pabrik', 'f0')).toBe('');
  });
});

describe('the header', () => {
  it('shows the official logo with its alt, the six links, the consult button, and a details menu with the same links for phones', () => {
    const h = header('live', 'beranda');
    expect(h).toContain('alt="HYDROMART, ke beranda"');
    expect(h).toContain('src="/brand/hydromart-horizontal.png"');
    expect(header('preview', 'beranda')).toContain('src="/situs/brand/hydromart-horizontal.png"');
    for (const label of ['Cara kerja', 'Paket', 'Depot kami', 'Galeri', 'Tentang', 'FAQ', 'Jadwalkan konsultasi']) expect(h.match(new RegExp(`>${label}</a>`, 'g')), label).toHaveLength(2);
    expect(h).toContain('<details class="menu"><summary>Menu</summary>');
  });

  it('marks the page it is on, and Tentang while on /kelola', () => {
    expect(header('live', 'galeri').match(/href="\/galeri" aria-current="page"/g)).toHaveLength(2);
    expect(header('live', 'kelola').match(/href="\/tentang" aria-current="true"/g)).toHaveLength(2);
    expect(header('live', 'beranda')).not.toContain('aria-current');
  });
});

describe('the footer', () => {
  const base = { privacyUrl: null, contactEmail: null };
  it('names the company, its registration and the six pages; the privacy and terms links only when their URL is set', () => {
    const off = footer(base);
    for (const t of ['PT Indowater Air Minum', 'Pemberi waralaba HYDROMART.', perusahaan.stpw, perusahaan.logoWaralaba, perusahaan.alamat, 'Depot dikelola PT Hydromart Kelola Profesional dan mitra waralaba.']) expect(off).toContain(t);
    for (const l of ['Peluang dan paket', 'Depot kami', 'Galeri', 'Tentang Indowater', 'Tentang Kelola', 'FAQ']) expect(off).toContain(`>${l}</a>`);
    expect(off).not.toMatch(/Kebijakan privasi|Syarat penggunaan|mailto|wa\.me/);
    const on = footer({ ...base, privacyUrl: 'https://hydromart.id/privasi', termsUrl: 'https://hydromart.id/syarat', waNumber: '6281234567890', contactEmail: 'halo@hydromart.id' });
    expect(on).toContain('<a href="https://hydromart.id/privasi">Kebijakan privasi</a>');
    expect(on).toContain('<a href="https://hydromart.id/syarat">Syarat penggunaan</a>');
    expect(on).toContain('<a href="mailto:halo@hydromart.id">halo@hydromart.id</a>');
    expect(on).toContain('data-wa href="https://wa.me/6281234567890" rel="noopener noreferrer">WhatsApp 0812 3456 7890</a>');
  });
});

// The staff screens still hold blocks per version, so their rules stay.
describe('the block rules', () => {
  const TABLE: Block = { type: 'TABLE', caption: 'Paket', columns: ['Paket', 'Modal'], rows: [{ label: 'Owner', cells: [{ figureKey: 'paket.owner.modal' }] }] };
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

  it('STEPS and CARDS parse rules', () => {
    expect(parseBlocks([{ type: 'STEPS', items: ['a'] }]).ok).toBe(true);
    expect(parseBlocks([{ type: 'STEPS', items: [{ title: 'a', text: 'b' }] }]).ok).toBe(true);
    expect(parseBlocks([{ type: 'STEPS', items: [{ title: 'a' }] }]).ok).toBe(false);
    expect(parseBlocks([CARDS]).ok).toBe(true);
    expect(parseBlocks([{ type: 'CARDS', items: [] }]).ok).toBe(false);
    expect(parseBlocks([{ type: 'CARDS', items: Array.from({ length: 7 }, () => ({ title: 'a', text: 'b' })) }]).ok).toBe(false);
    expect(parseBlocks([{ type: 'CARDS', items: [{ title: 'a', text: 'b', claimId: 'x' }] }]).ok).toBe(false);
    expect(blockRefs([CARDS]).claimIds).toEqual(['00000000-0000-4000-8000-000000000001']);
    expect(parseBlocks([{ type: 'HEADING', level: 2, text: 'A', id: 'Bad Id' }]).ok).toBe(false);
  });
});

describe('placeholders in what staff type', () => {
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
