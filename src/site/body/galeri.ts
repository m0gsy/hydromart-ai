// "/galeri": three groups of photos. A place whose photo has not arrived yet names the one that belongs there; the captions
// of the design were notes to fill in ("nama depot, kota"), so a photo has one only when its depot is known (photos.ts).
import { ctaBand, hero, photo, type BodyCtx } from '../parts';
import { PHOTOS, type Photo, type PhotoKey } from '../photos';
import { THEME as t } from '../theme';

const group = (id: string, title: string, text: string, rows: string[]): string =>
  `<section class="album" id="${id}"><div class="w"><div><h2>${title}</h2><p>${text}</p></div>${rows.map((r) => `<div class="deret">${r}</div>`).join('')}</div></section>`;

export const galeri = (ctx: BodyCtx): string => {
  const figure = (label: string, colour: string, shape: string, key?: PhotoKey): string => {
    const depot = key && (PHOTOS[key] as Photo).depot;
    return `<figure class="${shape}">${photo(ctx, label, colour, key)}${depot ? `<figcaption>${depot}</figcaption>` : ''}</figure>`;
  };
  return hero(
    'h-galeri',
    '',
    `<h1>Galeri</h1><p class="lead">Lihat depot HYDROMART, peralatannya, dan kegiatan tim kami dari dekat.</p><nav class="tab" aria-label="Pilih galeri"><a href="#depot">Depot</a><a href="#peralatan">Peralatan dan filter</a><a href="#kegiatan">Pelatihan dan pembukaan</a></nav>`,
  ) +
  group('depot', 'Depot', 'Tampak depan dan suasana depot yang sudah buka.', [
    figure('Foto tampak depan depot', 'f2', 'luas', 'depot') + figure('Foto ruang pengisian', 'f1', 'tegak', 'pengisianTegak'),
    figure('Foto pelanggan di depot', 'f3', 'r43') + figure('Foto galon siap antar', 'f1', 'r43', 'galonBojong') + figure('Foto papan nama depot', 'f2', 'r43', 'papanPerumnas'),
  ]) +
  group('peralatan', 'Peralatan dan filter', 'Mesin depot dan media filter HYDRO yang bersertifikat halal MUI.', [
    figure('Foto media filter HYDRO', 'f3', 'tegak') + figure('Foto mesin dan tabung filter depot', 'f1', 'luas'),
    figure('Foto pabrik grup HYDRO', 'f2', 'datar') + figure('Foto sertifikat uji lab air', 'f3', 'datar'),
  ]) +
  group('kegiatan', 'Pelatihan dan pembukaan depot', 'Mitra dan tim depot dilatih, lalu depot mulai melayani.', [
    figure('Foto pelatihan teknis', 'f0', 'r43') + figure('Foto pelatihan penjualan', 'f0', 'r43') + figure('Foto serah terima depot', 'f0', 'r43'),
    figure('Foto pembukaan depot baru', 'f0', 'luas') + figure('Foto mitra bersama tim', 'f0', 'tegak'),
  ]) +
  ctaBand(ctx, t.soft);
};
