// "/depot/<slug>": one depot. Its facts are depots.ts; the look is that of the pages about the companies (tentang.ts).
import { toko } from '../content';
import { alamat, depotPath, jam, kotaPendek, nearest, type Depot } from '../depots';
import { ctaBand, esc, hero, hrefTo, photo, type BodyCtx } from '../parts';
import { THEME as t } from '../theme';

const row = (k: string, v: string): string => `<div><dt>${k}</dt><dd>${v}</dd></div>`;
const away = (km: number): string => `${km.toFixed(1).replace('.', ',')} km`;

export const depotDetail = (ctx: BodyCtx, d: Depot): string =>
  hero(
    'h-tentang',
    '',
    `<h1>Depot HYDROMART ${esc(d.nama)}</h1><p class="lead">Depot air minum isi ulang di ${esc([d.daerah, d.kota].filter(Boolean).join(', '))}. Buka setiap hari pukul ${jam.buka} s.d. ${jam.tutup} WIB.</p>`,
  ) +
  `<section class="kerja"><div class="w"><div><h2>Pesan air dari rumah</h2><ul class="garis"><li>Galon isi ulang dan air kemasan.</li><li>Dipesan lewat situs atau aplikasi HYDROMART.</li><li>Diantar dari depot terdekat ke alamat Anda.</li></ul><a class="btn biru" href="${toko}">Pesan antar</a></div>${d.foto ? photo(ctx, d.foto, 'f1 r43', true) : ''}</div></section>` +
  `<section class="data"><div class="w"><h2>Alamat dan jam buka</h2><dl>${row('Alamat', esc(alamat(d)))}${row('Jam buka', `Setiap hari, ${jam.buka} s.d. ${jam.tutup} WIB`)}${row('Istirahat', `${jam.istirahat} WIB, hari Jumat ${jam.istirahatJumat} WIB`)}${row(
    'Peta',
    `<a href="https://www.google.com/maps/search/?api=1&amp;query=${d.lat},${d.lng}" rel="noopener noreferrer">Buka lokasi di Google Maps</a>`,
  )}${row(
    'Depot terdekat lainnya',
    nearest(d, 3)
      .map((o) => `<a href="${esc(hrefTo(ctx.mode, depotPath(o.depot)))}">${esc(o.depot.nama)}, ${esc(kotaPendek(o.depot))}</a> (${away(o.km)})`)
      .concat(`<a href="${esc(hrefTo(ctx.mode, '/depot'))}">Lihat semua depot</a>`)
      .join('<br>'),
  )}</dl></div></section>` +
  ctaBand(ctx, t.soft);
