// "/": the opening with the price badge, the 55 depots, the photos, the five steps, the packages, the prospectus, who is
// behind the brand, three questions and the consultation form.
import { biayaDepot, depotPer, group, jumlahDepot, owner, perusahaan, promoAktif, wilayah } from '../content';
import { consultForm } from '../form';
import { button, check, checks, consult, esc, hero, hrefTo, noPromise, photo, waButton, waveInto, type BodyCtx } from '../parts';
import { THEME as t } from '../theme';

const BOTTLE = 'M150 46h60v26c0 22 24 30 48 40 30 12 44 34 44 62v246c0 34-22 56-56 56H114c-34 0-56-22-56-56V174c0-28 14-50 44-62 24-10 48-18 48-40z';
const dot = (cx: number, cy: number, r: number, o: string): string => `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${t.paper}" fill-opacity="${o}"/>`;
const gallon = (): string =>
  `<svg class="galon" role="img" aria-label="Ilustrasi galon air HYDROMART" viewBox="0 0 360 500"><defs><clipPath id="hm-galon"><path d="${BOTTLE}"/></clipPath></defs>` +
  `<rect x="138" y="8" width="84" height="40" rx="10" fill="${t.navy}"/><path d="${BOTTLE}" fill="${t.badge}"/><path d="${BOTTLE}" fill="${t.paper}" fill-opacity=".16" stroke="${t.paper}" stroke-opacity=".8" stroke-width="3"/>` +
  `<g clip-path="url(#hm-galon)"><path class="ayun" d="M-60 196c30-14 60-14 90 0s60 14 90 0 60-14 90 0 60 14 90 0 60-14 90 0 60 14 90 0v320H-60z" fill="${t.water}" fill-opacity=".6"/>${dot(112, 236, 6, '.7')}${dot(250, 224, 9, '.55')}${dot(228, 250, 4, '.7')}</g>` +
  `<path d="M60 262h240M60 384h240" stroke="${t.paper}" stroke-opacity=".45" stroke-width="3"/><rect x="70" y="284" width="220" height="78" rx="12" fill="${t.paper}"/>` +
  `<text class="g1" x="180" y="330" text-anchor="middle" font-size="29"><tspan fill="${t.blue}">HYDRO</tspan><tspan fill="${t.step}">MART</tspan></text>` +
  `<text class="g2" x="180" y="349" text-anchor="middle" font-size="10" letter-spacing="1.6" fill="${t.blue}">HALAL DAN HIGIENIS</text>` +
  `<path d="M84 172c0-18 10-30 26-38" stroke="${t.paper}" stroke-opacity=".85" stroke-width="6" stroke-linecap="round" fill="none"/></svg>`;

const badge = (ctx: BodyCtx): string =>
  `<a class="lencana" href="${esc(hrefTo(ctx.mode, '/peluang'))}"><span><span>Paket Owner</span><b${promoAktif ? '' : ' class="besar"'}>${owner.harga}</b>` +
  (promoAktif ? `<small>Di pameran dan event</small><span class="promo">${owner.promo}</span>` : `<small>untuk ${owner.untuk}</small>`) +
  `</span></a>`;

const opening = (ctx: BodyCtx): string =>
  hero(
    'h-beranda',
    'c-beranda',
    `<div class="kata"><p class="stpw">${check(20, t.green)}Waralaba terdaftar, STPW di OSS ${perusahaan.stpwTanggal}</p><h1>Buka depot air minum isi ulang HYDROMART di lingkungan Anda.</h1>` +
      `<p class="lead">Waralaba dari PT Indowater Air Minum. Lima tahap dari konsultasi sampai depot buka. Prospektus Anda terima sebelum perjanjian ditandatangani.</p>` +
      `<div class="aksi">${consult(ctx)}${waButton(ctx)}</div></div>` +
      `<div class="gambar"><div class="kolase">${photo(ctx, 'depotTegak', 'f1', true)}<div>${photo(ctx, 'pelanggan', 'f3', true) || photo(ctx, 'depotMetland', 'f3', true)}${photo(ctx, 'timBojong', 'f2', true)}</div></div>${gallon()}${badge(ctx)}</div>`,
  );

const spread = (ctx: BodyCtx): string =>
  `<section class="sebar"><div class="w"><div class="kiri"><h2><span>${jumlahDepot}</span>depot HYDROMART sudah buka.</h2>` +
  `<p>Data per ${depotPer}. Depot tersebar di Jabodetabek dan Sragen, Jawa Tengah, dikelola PT Hydromart Kelola Profesional dan mitra waralaba.</p>${button(ctx, 'tepi', '/depot', 'Lihat semua depot')}</div>` +
  `<div class="kanan"><div class="pita" role="img" aria-label="Sebaran ${jumlahDepot} depot: ${wilayah.map((w) => `${w.nama} ${w.jumlah}`).join(', ')}">${wilayah.map((w) => `<div class="p-${w.id}">${w.jumlah}</div>`).join('')}</div>` +
  `<ul>${wilayah.map((w) => `<li><span class="kotak p-${w.id}" aria-hidden="true"></span>${w.sebutan ?? w.nama}, ${w.jumlah} depot</li>`).join('')}</ul></div></div></section>`;

const photos = (ctx: BodyCtx): string =>
  `<section class="lihat"><div class="w"><div class="judul"><h2>Lihat sendiri depotnya</h2>${button(ctx, 'biru', '/galeri', 'Buka galeri foto')}</div>` +
  `<div class="empat">${photo(ctx, 'depotPerumnas', 'f0')}${photo(ctx, 'pengisian', 'f1')}${photo(ctx, 'pelatihan', 'f0') || photo(ctx, 'depotRatna', 'f0')}${photo(ctx, 'pembukaan', 'f1') || photo(ctx, 'depotPuriGading', 'f1')}</div></div></section>`;

const STEPS = [
  ['Konsultasi', 'Bicara dengan tim kami tentang lokasi dan kesiapan Anda.'],
  ['Survei lokasi', 'Tim kami menilai lokasi yang Anda usulkan.'],
  ['Prospektus diserahkan', 'Anda menerima prospektus sebelum perjanjian ditandatangani.'],
  ['Perjanjian dan pembangunan', 'Perjanjian ditandatangani, lalu depot dibangun sesuai standar.'],
  ['Pelatihan dan buka', 'Anda dan tim depot dilatih, lalu depot mulai melayani.'],
] as const;
const howItWorks = (): string =>
  `<section class="cara" id="cara-kerja"><div class="w"><h2>Bagaimana cara kerja waralaba HYDROMART?</h2><ol class="tahap">${STEPS.map(
    ([title, text], i) => `<li><div class="titik" aria-hidden="true"><span>${i + 1}</span></div><div class="isi"><h3>${title}</h3><p>${text}</p></div></li>`,
  ).join('')}</ol></div></section>`;

const packages = (ctx: BodyCtx): string =>
  `<section class="paket" id="paket"><div class="w"><h2>Paket apa saja yang tersedia?</h2><div class="dua">` +
  `<article class="kartu tua"><div class="harga"><div><h3>Paket Owner</h3><p>${owner.milik}</p></div><div><p class="angka">${owner.harga}</p><p class="ket">Untuk ${owner.untuk}.</p>${
    promoAktif ? `<p class="ket tebal">Promo khusus pameran dan event: ${owner.promo}.</p>` : ''
  }</div></div><ul class="cek">${checks(owner.manfaat, 24, t.green)}</ul>${button(ctx, 'hijau', '/peluang', 'Lihat peluang dan paket')}</article>` +
  `<article class="kartu terang"><h3>Paket Group</h3><p>${group.untuk}</p><p class="angka">${group.slot.harga} <span>per slot</span></p><ul>${group.ringkas.map((r) => `<li>${r}</li>`).join('')}</ul><a class="taut" href="${esc(hrefTo(ctx.mode, '/konsultasi'))}">Jadwalkan konsultasi</a></article>` +
  `</div>${noPromise()}</div></section>`;

const bar = (x: number, y: number, w: number, h: number, fill: string): string => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${h / 2}" fill="${fill}"/>`;
const prospectus = (): string =>
  `<section class="prospektus" id="prospektus"><div class="w"><svg class="berkas" aria-hidden="true" viewBox="0 0 300 340"><rect x="56" y="34" width="210" height="280" rx="16" fill="${t.blue5}" transform="rotate(7 161 174)"/><rect x="40" y="26" width="210" height="280" rx="16" fill="${t.paper}" stroke="${t.blue}" stroke-width="3"/>` +
  bar(66, 56, 110, 16, t.navy) + bar(66, 86, 150, 10, t.blue4) + bar(66, 124, 158, 8, t.blue5) + bar(66, 144, 158, 8, t.blue5) + bar(66, 164, 120, 8, t.blue5) + bar(66, 198, 158, 8, t.blue5) + bar(66, 218, 90, 8, t.blue5) +
  `<circle cx="198" cy="256" r="30" fill="${t.green}"/><path d="M184 256l10 10 18-20" fill="none" stroke="${t.navy}" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/></svg>` +
  `<div><h2>Apa yang ada di prospektus?</h2><ul class="garis"><li>Prospektus diserahkan sebelum perjanjian ditandatangani.</li><li>Berisi profil PT Indowater Air Minum, rincian biaya, hak dan kewajiban mitra.</li><li>Tanyakan apa saja kepada tim kami sebelum Anda menandatangani.</li></ul></div></div></section>`;

const behind = (ctx: BodyCtx): string =>
  `<section class="siapa"><div class="w"><h2>Siapa di balik HYDROMART?</h2><div class="dua"><div class="daftar"><p>Waralaba yang terdaftar</p>` +
  `<div><p>Nomor STPW, terdaftar di OSS ${perusahaan.stpwTanggal}</p><p class="nomor">${perusahaan.stpw}</p></div><div><p>Logo Waralaba Indonesia terdaftar</p><p class="nomor">${perusahaan.logoWaralaba}</p></div></div>` +
  `<div class="pihak"><div><h3>PT Indowater Air Minum</h3><p>Pemilik merek dan pemberi waralaba HYDROMART.</p><a class="taut" href="${esc(hrefTo(ctx.mode, '/tentang'))}">Tentang Indowater</a></div>` +
  `<div><h3>PT Hydromart Kelola Profesional</h3><p>Mengelola depot milik sendiri dan membantu operasional depot mitra.</p><a class="taut" href="${esc(hrefTo(ctx.mode, '/kelola'))}">Tentang Kelola</a></div>` +
  `<div><h3>Uji lab air rutin</h3><p>Setiap depot diuji secara berkala.</p></div><div><h3>Filter HYDRO</h3><p>Media filter diproduksi pabrik grup HYDRO sendiri dan bersertifikat halal MUI.</p></div></div></div></div></section>`;

const questions = (ctx: BodyCtx): string =>
  `<section class="tanya"><div class="w"><div class="kiri"><h2>Pertanyaan yang sering diajukan</h2>${button(ctx, 'tepi', '/faq', 'Lihat semua pertanyaan')}</div><dl class="jawab">` +
  `<div><dt>Berapa biaya membuka depot?</dt><dd>${biayaDepot}</dd></div>` +
  `<div><dt>Apakah hasil usaha bisa dipastikan?</dt><dd>Tidak. Kami tidak menjanjikan hasil usaha. Hasil tiap depot berbeda, bergantung pada lokasi dan pengelolaan.</dd></div>` +
  `<div><dt>Berapa lama dari konsultasi sampai depot buka?</dt><dd>Bergantung pada lokasi dan perizinan.</dd></div></dl></div></section>`;

const contact = (ctx: BodyCtx): string =>
  `<section class="kontak" id="kontak">${waveInto(t.paper)}<div class="w"><div class="kiri"><h2>Jadwalkan konsultasi</h2><p class="lead">Isi data singkat ini. Konsultasi tanpa biaya dan tanpa kewajiban.</p>${
    ctx.waNumber ? `<p>Lebih nyaman lewat chat? Tim kami juga menjawab di WhatsApp.</p>${waButton(ctx)}` : ''
  }</div><div class="kanan">${consultForm(ctx)}</div></div></section>`;

export const beranda = (ctx: BodyCtx): string =>
  opening(ctx) + spread(ctx) + photos(ctx) + howItWorks() + packages(ctx) + prospectus() + behind(ctx) + questions(ctx) + contact(ctx);
