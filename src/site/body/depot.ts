// "/depot": the depots per region, as bubbles and as a list the bubbles, the region buttons and the search filter (script.ts).
// Without the script the whole list shows.
import { depotPer, jumlahDepot, wilayah } from '../content';
import { depotByName, depotPath } from '../depots';
import { ctaBand, esc, hero, hrefTo, pin, type BodyCtx } from '../parts';
import { THEME as t } from '../theme';

const nameCount = wilayah.reduce((n, w) => n + w.depot.length, 0);
const bubble = (w: (typeof wilayah)[number]): string =>
  `<div class="b-${w.id}"><button type="button" data-pilih="${w.id}" aria-pressed="false" aria-label="Tampilkan depot di ${w.sebutan ?? w.nama}, ${w.jumlah} depot">${w.jumlah}</button><span>${(w.sebutan ?? w.nama).replace(', ', ',<br>')}</span></div>`;
const chip = (id: string, label: string, n: number): string => `<button type="button" data-pilih="${id}" aria-pressed="${id === 'semua'}"><span>${label}</span><b>${n}</b></button>`;

/** A name, linked to its page when the depot has one. */
const name = (ctx: BodyCtx, d: string): string => {
  const own = depotByName(d);
  return own ? `<a href="${esc(hrefTo(ctx.mode, depotPath(own)))}">${d}</a>` : d;
};

export const depot = (ctx: BodyCtx): string =>
  hero(
    'h-depot',
    null,
    `<div class="kata"><h1>Depot kami</h1><p class="sorot">Ada ${jumlahDepot} depot HYDROMART yang buka per ${depotPer}.</p><p class="lead">Di Jabodetabek dan Sragen, Jawa Tengah. Depot dikelola PT Hydromart Kelola Profesional dan mitra waralaba, dan di bawah ini dikelompokkan per wilayah.</p></div>` +
      `<div class="skema"><div>${['tangerang', 'jakarta', 'bekasi', 'depok', 'bogor', 'lain'].map((id) => bubble(wilayah.find((w) => w.id === id)!)).join('')}</div><p>Skema sebaran, bukan peta berskala. Ketuk lingkaran untuk melihat depot di wilayah itu.</p></div>`,
  ) +
  `<section class="cari" id="daftar-depot"><div class="w"><div class="saring"><div class="keping" role="group" aria-label="Pilih wilayah">${chip('semua', 'Semua wilayah', jumlahDepot)}${wilayah.map((w) => chip(w.id, w.nama, w.jumlah)).join('')}</div>` +
  `<div class="isian"><label for="cari-depot">Cari nama depot</label><input id="cari-depot" type="search" autocomplete="off" placeholder="Contoh: Jatiasih"></div></div>` +
  `<p id="depot-ringkas" aria-live="polite">Menampilkan ${nameCount} nama depot.</p>` +
  wilayah.map((w) => `<section class="lebar" data-wilayah="${w.id}"><h2>${w.judul ?? w.nama}</h2><ul>${w.depot.map((d) => `<li>${pin()}<span>${name(ctx, d)}</span></li>`).join('')}</ul></section>`).join('') +
  `<div class="lebar" id="depot-kosong" hidden><p>Tidak ada depot dengan nama itu.</p><p>Coba nama lain, atau tampilkan lagi semua wilayah.</p><button class="btn tepi" type="button" id="depot-ulang">Tampilkan semua depot</button></div>` +
  `<p class="undang">Belum ada HYDROMART di lingkungan Anda? Depot berikutnya bisa Anda yang buka.</p></div></section>` +
  ctaBand(ctx, t.page);
