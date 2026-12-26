// "/galeri": three groups of photos and the depot clips. A photo that has not arrived leaves its place out, a group without any photo leaves the
// page with its tab. The caption is the one of the design ("nama depot, kota"), only where the depot is known (photos.ts).
import { basePath } from '../mode';
import { ctaBand, hero, photo, type BodyCtx } from '../parts';
import { photoAt, VIDEOS, type PhotoPlace } from '../photos';
import { THEME as t } from '../theme';

export const galeri = (ctx: BodyCtx): string => {
  const figure = (place: PhotoPlace, colour: string, shape: string): string => {
    const p = photoAt(place);
    return p ? `<figure class="${shape}">${photo(ctx, place, colour)}${p.depot ? `<figcaption>${p.depot}</figcaption>` : ''}</figure>` : '';
  };
  const three = (a: PhotoPlace, b: PhotoPlace, c: PhotoPlace): string => figure(a, 'f1', 'r43') + figure(b, 'f2', 'r43') + figure(c, 'f3', 'r43');
  const brand = `${basePath(ctx.mode)}/brand`;
  // preload="none": a clip is fetched when a visitor starts it, never before. No playsinline: a small card on an iPhone plays full screen.
  const clips = VIDEOS.map(
    (v) => `<figure><video controls preload="none" width="540" height="960" poster="${brand}/video-${v.name}.webp" src="${brand}/video-${v.name}.mp4" aria-label="Video ${v.title}"></video><figcaption>${v.title}</figcaption></figure>`,
  ).join('');
  const groups = [
    {
      id: 'depot', tab: 'Depot', title: 'Depot', ground: t.page, text: 'Tampak depan dan suasana depot yang sudah buka.',
      rows: [
        figure('depot', 'f2', 'luas') + figure('pengisianTegak', 'f1', 'tegak'),
        (figure('pelanggan', 'f3', 'r43') || figure('papanMetland', 'f3', 'r43')) + figure('galonBojong', 'f1', 'r43') + figure('papanPerumnas', 'f2', 'r43'),
        three('depotSumurBatu', 'depotRawalumbu', 'depotTamanSari'),
        three('depotWismaAsri', 'depotKayuringin', 'depotJatiasih'),
        three('depotPuriGadingLebar', 'depotRatnaLebar', 'depotPalmerah'),
        three('petugasJoglo', 'depotMobil', 'petugasBeji'),
        figure('depotPapanH', 'f1', 'r43') + figure('trukTangki', 'f3', 'r43'),
      ],
    },
    { id: 'video', tab: 'Video', title: 'Video depot', ground: t.soft, text: 'Lihat suasana depot kami lewat video singkat. Video tidak bersuara.', rows: [clips] },
    {
      id: 'peralatan', tab: 'Peralatan dan filter', title: 'Peralatan dan filter', ground: t.paper, text: 'Mesin depot dan media filter HYDRO yang bersertifikat halal MUI.',
      rows: [
        (figure('mediaFilter', 'f3', 'tegak') || figure('tabungFilter', 'f3', 'tegak')) + figure('mesinFilter', 'f1', 'luas'),
        (figure('pabrik', 'f2', 'datar') || figure('tangkiFilter', 'f2', 'datar')) + figure('ujiLab', 'f3', 'datar') + figure('sertifikatHalal', 'f1', 'datar'),
      ],
    },
    {
      id: 'kegiatan', tab: 'Pelatihan dan kegiatan', title: 'Pelatihan dan kegiatan tim', ground: t.soft, text: 'Tim depot berlatih dan berkumpul bersama.',
      rows: [
        three('pelatihanTeknis', 'pelatihanMateri', 'pelatihan'),
        figure('timDepot', 'f0', 'luas') + figure('timDepotTegak', 'f0', 'tegak'),
        three('pertemuan', 'pelatihanMeja', 'timKencanaLoka'),
        three('pengarahan', 'pengajian', 'makanBersama'),
        figure('serahTerima', 'f0', 'r43') + figure('pembukaanBaru', 'f0', 'r43') + figure('mitraTim', 'f0', 'r43'),
      ],
    },
  ]
    .map((g) => ({ ...g, rows: g.rows.filter(Boolean) }))
    .filter((g) => g.rows.length);
  const tabs = groups.length > 1 ? `<nav class="tab" aria-label="Pilih galeri">${groups.map((g) => `<a href="#${g.id}">${g.tab}</a>`).join('')}</nav>` : '';
  return (
    hero('h-galeri', '', `<h1>Galeri</h1><p class="lead">Lihat depot HYDROMART, peralatannya, dan kegiatan tim kami dari dekat.</p>${tabs}`) +
    groups
      .map((g) => `<section class="album" id="${g.id}"><div class="w"><div><h2>${g.title}</h2><p>${g.text}</p></div>${g.rows.map((r) => `<div class="deret">${r}</div>`).join('')}</div></section>`)
      .join('') +
    ctaBand(ctx, groups.at(-1)?.ground ?? t.page)
  );
};
