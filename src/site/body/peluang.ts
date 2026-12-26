// "/peluang": the two packages side by side, what comes with Paket Owner, and Paket Group in full.
import { banding, group, owner, promoAktif, proposalPdf, type Sel } from '../content';
import { checks, ctaBand, download, hero, noPromise, photo, sheet, type BodyCtx } from '../parts';
import { basePath } from '../mode';
import { THEME as t } from '../theme';

const cell = (c: Sel): string => (typeof c === 'string' ? c : `<strong>${c[0]}</strong>${c[1] ? ` ${c[1]}` : ''}`);
// The roles repeat what the elements mean: on a phone the table is laid out as cards, and a browser that sees
// display:block on a table forgets it was one.
const table = (): string =>
  `<div class="banding"><table role="table"><thead role="rowgroup"><tr role="row"><td role="cell"></td><th scope="col" role="columnheader">Paket Owner</th><th scope="col" role="columnheader">Paket Group</th></tr></thead><tbody role="rowgroup">${banding(promoAktif())
    .map(
      (r) =>
        `<tr role="row"><th scope="row" role="rowheader">${r.baris}</th><td role="cell" data-k="Paket Owner">${cell(r.owner)}</td><td role="cell" data-k="Paket Group">${cell(r.group)}</td></tr>`,
    )
    .join('')}</tbody></table></div>`;

const proposal = (ctx: BodyCtx): string =>
  `<div class="proposal" id="unduh-proposal"><div>${sheet()}<div><h3>Daftar peralatan ada di proposal Paket Owner</h3><p>Peralatan depot yang Anda terima dirinci di proposal paket usaha depot HYDROMART.</p></div></div>${
    proposalPdf ? `<a class="btn biru" href="${basePath(ctx.mode)}/brand/${proposalPdf}">${download()}Unduh proposal (PDF)</a>` : ''
  }</div>`;

const groupSection = (): string =>
  `<section class="group" id="group"><div class="w"><div class="buka"><h2>${group.judul}</h2><p>${group.pengantar}</p></div><div class="dua">` +
  `<article class="kartu tua"><div><h3>Harga per slot</h3><p class="angka">${group.slot.harga}</p><p>${group.minimal}</p></div><div class="petak"><div aria-hidden="true">${'<span></span>'.repeat(group.slot.jumlah)}</div><p>${group.membuka}</p></div></article>` +
  `<article class="kartu terang"><h3>Bagi hasil</h3><div class="pita" role="img" aria-label="${group.bagiSebutan}"><div class="mitra">${group.bagi.mitra}%</div><div class="kelola">${group.bagi.pengelola}%</div></div>` +
  `<ul>${group.bagian.map((b, i) => `<li><span class="kotak ${i === 0 ? 'mitra' : 'kelola'}" aria-hidden="true"></span>${b}</li>`).join('')}</ul><p>${group.dividen}</p></article></div>` +
  `<ul class="cek">${checks(group.pokok, 26, t.greenText)}</ul>${noPromise('Struktur kepemilikan, dokumen dan risikonya dijelaskan saat konsultasi.')}` +
  `<div class="lebih"><h3>Prospektus Anda terima lebih dulu</h3><p>Prospektus diserahkan sebelum perjanjian ditandatangani. Isinya profil PT Indowater Air Minum, rincian biaya, hak dan kewajiban mitra.</p><p>Tanyakan apa saja kepada tim kami sebelum Anda menandatangani.</p></div></div></section>`;

export const peluang = (ctx: BodyCtx): string =>
  hero(
    'h-peluang',
    'c-peluang',
    `<div class="kata"><h1>Peluang dan paket kemitraan</h1><p class="lead">HYDROMART menawarkan dua cara memiliki depot air minum isi ulang. Biaya resmi setiap paket ada di prospektus yang Anda terima sebelum perjanjian ditandatangani.</p></div>` +
      `<div class="biaya"><p>Biaya Paket Owner</p><p class="angka">${owner.harga}</p><p>Untuk ${owner.untuk}. Rincian resmi ada di prospektus.</p>${promoAktif() ? `<p class="promo">Promo khusus pameran dan event: <strong>${owner.promo}</strong></p>` : ''}</div>`,
  ) +
  `<section class="beda"><div class="w"><h2>Owner atau Group, apa bedanya?</h2>${table()}${noPromise()}</div></section>` +
  `<section class="dapat"><div class="w"><div class="kiri"><h2>Yang Anda dapat di Paket Owner</h2>${photo(ctx, 'depotBojong', 'f1 r43')}</div><ul class="garis cek">${checks([owner.milik, ...owner.manfaat], 28, t.greenText)}</ul>${proposal(ctx)}</div></section>` +
  groupSection() +
  ctaBand(ctx, t.soft);
