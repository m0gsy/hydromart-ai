import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

import { group, jumlahDepot, owner, perusahaan, wilayah } from './content';
import { PAGES } from './pages';
import { PHOTOS, VIDEOS } from './photos';
import { renderPage, type RenderCtx } from './render';

const show = (slug: string, render = renderPage): string => {
  const ctx: RenderCtx = { mode: 'live', page: { slug, title: slug, metaTitle: slug, metaDescription: slug }, origin: null, indexable: true, waNumber: '628123456789', privacyUrl: 'https://hydromart.id/privasi', contactEmail: 'halo@hydromart.id' };
  return render(ctx, '/');
};
/** The words a visitor reads: no markup, no style, no drawing. */
const words = (html: string): string => html.replace(/<style>[\s\S]*?<\/style>|<svg[\s\S]*?<\/svg>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

describe('the facts of 21 December 2026', () => {
  it('are the ones the owner gave', () => {
    expect(Object.fromEntries(wilayah.map((w) => [w.nama, w.jumlah]))).toEqual({ Bekasi: 23, Tangerang: 13, Jakarta: 6, Bogor: 6, Depok: 6, Sragen: 1 });
    expect(jumlahDepot).toBe(55);
    expect([owner.harga, owner.promo, group.slot, group.bagi]).toEqual(['Rp388 juta', 'Rp350 juta', { harga: 'Rp100 juta', jumlah: 20, senilai: 'Rp2 miliar', depot: 4 }, { mitra: 70, pengelola: 30 }]);
  });

  it('list 48 names, each once (the list of 7 December, corrected on 26 December; a newer one replaces it)', () => {
    const names = wilayah.flatMap((w) => w.depot);
    expect(names).toHaveLength(48);
    expect(new Set(names).size).toBe(48);
  });
});

describe('the pages', () => {
  it('type no price, count or percentage themselves: those come from content.ts', () => {
    const dir = join(process.cwd(), 'src/site/body');
    for (const f of [...readdirSync(dir).map((n) => join(dir, n)), join(process.cwd(), 'src/site/form.ts'), join(process.cwd(), 'src/site/render.ts')]) {
      const code = readFileSync(f, 'utf8').replace(/^\/\/.*$/gm, '');
      expect(code.match(/Rp ?\d+|\d+ (juta|miliar|slot|depot|persen|nama)\b|\d+%|PB-UMKU|WI-\d+|\b20[23]\d\b/g), f).toBeNull();
    }
  });

  it.each(PAGES.map((p) => p.slug))('%s shows no note of the design, no old count and no dash or emoji', (slug) => {
    const text = words(show(slug));
    expect(text).not.toMatch(/[[\]]|47 depot|31 Desember 2026|\u2014|\p{Extended_Pictographic}/u);
    expect(text).not.toMatch(/undefined|null|NaN/);
  });

  it('say that no result is promised wherever the packages are', () => {
    for (const slug of ['beranda', 'peluang', 'faq']) expect(words(show(slug)), slug).toContain('Kami tidak menjanjikan hasil usaha');
    for (const slug of ['beranda', 'tentang']) expect(words(show(slug)), slug).toContain(perusahaan.stpw);
  });

  it('show the promo price on Beranda and Peluang through 31 December 2026 WIB, and nowhere from the next minute', () => {
    try {
      vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-31T23:59:59+07:00') });
      for (const slug of ['beranda', 'peluang']) expect(words(show(slug)), slug).toContain('Rp350 juta');
      vi.setSystemTime(new Date('2027-01-01T00:00:00+07:00'));
      for (const p of PAGES) expect(words(show(p.slug)), p.slug).not.toMatch(/Rp350|[Pp]romo/);
      for (const slug of ['beranda', 'peluang']) expect(words(show(slug)), slug).toContain('Rp388 juta');
    } finally {
      vi.useRealTimers();
    }
  });

  it('offers the proposal of Paket Owner when there is a file, and hides the button when there is none', async () => {
    for (const file of ['proposal.pdf', null]) {
      vi.resetModules();
      vi.doMock('./content', async (real) => ({ ...(await real<typeof import('./content')>()), proposalPdf: file }));
      const html = show('peluang', (await import('./render')).renderPage);
      vi.doUnmock('./content');
      expect(html).toContain('Daftar peralatan ada di proposal Paket Owner');
      expect([html.includes('Unduh proposal (PDF)'), html.includes('/brand/proposal.pdf"')]).toEqual([!!file, !!file]);
    }
  });

  it('shows no empty frame: a photo that has not arrived takes its place, its group and its tab with it', () => {
    for (const p of PAGES) expect(show(p.slug), p.slug).not.toMatch(/<(figure|div class="deret")[^>]*><\/|Foto (pelanggan|pelatihan|kantor|media)/);
    const html = show('galeri');
    for (const id of ['depot', 'video', 'peralatan', 'kegiatan']) expect([html.includes(`<section class="album" id="${id}">`), html.includes(`<a href="#${id}">`)], id).toEqual([true, true]);
    for (const { file } of Object.values(PHOTOS)) expect(PAGES.some((p) => show(p.slug).includes(`/brand/${file}"`)), file).toBe(true);
    for (const { name } of VIDEOS) expect(html, name).toContain(`preload="none" width="540" height="960" poster="/brand/video-${name}.webp" src="/brand/video-${name}.mp4"`);
  });
});
