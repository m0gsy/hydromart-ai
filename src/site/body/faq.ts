// "/faq": the questions in three groups, all open: nothing to unfold.
import { biayaDepot, perusahaan } from '../content';
import { ctaBand, esc, hero, hrefTo, waButton, type BodyCtx } from '../parts';
import { THEME as t } from '../theme';

const GROUPS = (ctx: BodyCtx) =>
  [
    ['memulai', 'Memulai', [
      ['Bagaimana cara memulai?', 'Isi formulir konsultasi. Tim kami menghubungi Anda untuk menjelaskan prospektus dan langkah selanjutnya.'],
      ['Apakah ada pendampingan?', 'Ada. Indowater mendampingi calon mitra dari konsultasi sampai depot berjalan.'],
      ['Berapa lama dari konsultasi sampai depot buka?', 'Bergantung pada lokasi dan perizinan.'],
    ]],
    ['biaya', 'Biaya dan hasil', [
      ['Berapa biaya membuka depot?', `${biayaDepot} <a href="${esc(hrefTo(ctx.mode, '/peluang'))}">Lihat peluang dan paket</a>`],
      ['Apakah ada biaya royalti?', 'Paket Owner tidak dikenakan biaya royalti maupun biaya manajemen. Rinciannya tercantum di prospektus.'],
      ['Apakah hasil usaha bisa dipastikan?', 'Tidak. Kami tidak menjanjikan hasil usaha.'],
      ['Apakah hasil tiap depot sama?', 'Tidak. Hasilnya berbeda-beda, bergantung pada lokasi dan cara depot dikelola.'],
    ]],
    ['pengelolaan', 'Pengelolaan depot', [['Siapa yang mengelola depot?', 'Anda bisa mengelola depot sendiri, atau depot dikelola tim HYDROMART.']]],
  ] as const;

export const faq = (ctx: BodyCtx): string => {
  const groups = GROUPS(ctx);
  return (
    hero('h-faq', '', `<h1>Pertanyaan yang sering diajukan</h1><p class="lead">Jawaban atas pertanyaan yang sering diajukan calon mitra tentang kemitraan depot HYDROMART.</p>`) +
    `<section class="soal"><div class="w"><aside><nav aria-label="Kelompok pertanyaan">${groups.map(([id, title]) => `<a href="#${id}">${title}</a>`).join('')}</nav>` +
    `<div class="belum"><p>Belum terjawab?</p><p>Tanyakan langsung ke tim kemitraan. Jam kerja, ${perusahaan.jamKerja}.</p>${waButton(ctx, 'hijau')}</div></aside><div class="isi">` +
    groups.map(([id, title, items]) => `<section class="lebar" id="${id}"><h2>${title}</h2><dl class="jawab">${items.map(([q, a]) => `<div><dt>${q}</dt><dd>${a}</dd></div>`).join('')}</dl></section>`).join('') +
    `</div></div></section>` +
    ctaBand(ctx, t.page)
  );
};
