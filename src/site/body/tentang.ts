// "/tentang" and "/kelola": the two companies behind the brand, one tab each.
import { depotPer, jumlahDepot, perusahaan } from '../content';
import { big, button, consult, ctaBand, emailOk, esc, hero, hrefTo, photo, type BodyCtx } from '../parts';
import { THEME as t } from '../theme';

const tabs = (ctx: BodyCtx, here: '/tentang' | '/kelola'): string =>
  `<nav class="tab" aria-label="Halaman tentang">${([['/tentang', 'Tentang Indowater'], ['/kelola', 'Tentang Kelola']] as const)
    .map(([path, label]) => `<a href="${esc(hrefTo(ctx.mode, path))}"${path === here ? ' aria-current="page"' : ''}>${label}</a>`)
    .join('')}</nav>`;

const SOURCE = [
  ['Sumber air pegunungan', 'Air baku depot berasal dari sumber air pegunungan.', '<path d="M2.5 19l6.5-11 4 6.5 2.5-3.5 6 8z"/><path d="M7 11.5l2 1.5 2-1.5"/>'],
  ['Media filter HYDRO', 'Diproduksi sendiri oleh grup HYDRO dan bersertifikat halal MUI.', '<rect x="7" y="4" width="10" height="16" rx="2"/><path d="M10 2h4M7 9h10M7 15h10M12 20v2"/>'],
  ['Uji lab di depot', 'Air di setiap depot diuji lab secara berkala.', '<path d="M9 3h6M10 3v6l-5 9a2 2 0 0 0 1.8 3h10.4A2 2 0 0 0 19 18l-5-9V3"/><path d="M7.5 15h9"/>'],
] as const;

const row = (k: string, v: string): string => `<div><dt>${k}</dt><dd>${v}</dd></div>`;
const mail = (address: string): string => `<a href="mailto:${esc(address)}">${esc(address)}</a>`;

export const tentang = (ctx: BodyCtx): string =>
  hero(
    'h-tentang',
    '',
    `${tabs(ctx, '/tentang')}<h1>Tentang Indowater</h1><p class="lead">PT Indowater Air Minum adalah pemilik merek HYDROMART dan pemberi waralabanya. HYDROMART didukung grup HYDRO, yang memproduksi sendiri media filter HYDRO.</p>`,
  ) +
  `<section class="kerja"><div class="w">${photo(ctx, 'Foto kantor Indowater', 'f1 r43')}<div><h2>Apa yang dikerjakan Indowater</h2><ul class="garis"><li>Memiliki merek HYDROMART.</li><li>Memberikan waralaba kepada mitra.</li><li>Mengelola data calon mitra.</li></ul></div></div></section>` +
  `<section class="cara"><div class="w"><h2>Dari sumber air sampai ke galon</h2><ol class="tahap tiga">${SOURCE.map(
    ([title, text, art]) => `<li><div class="titik" aria-hidden="true"><span>${big(art)}</span></div><div class="isi"><h3>${title}</h3><p>${text}</p></div></li>`,
  ).join('')}</ol></div></section>` +
  `<section class="data"><div class="w"><h2>Data perusahaan</h2><dl>${row('Nama perusahaan', perusahaan.nama)}${row('Nomor STPW', `${perusahaan.stpw}, terdaftar di OSS pada ${perusahaan.stpwTanggal}`)}${row('Logo Waralaba Indonesia', `Terdaftar, nomor ${perusahaan.logoWaralaba}`)}${row('Alamat', perusahaan.alamat)}${row('Pengelola depot', 'PT Hydromart Kelola Profesional bersama mitra waralaba')}${
    emailOk(ctx.contactEmail) ? row('Email', mail(ctx.contactEmail)) : ''
  }</dl></div></section>` +
  ctaBand(ctx, t.soft);

export const kelola = (ctx: BodyCtx): string =>
  hero(
    'h-tentang',
    '',
    `${tabs(ctx, '/kelola')}<h1>Tentang Kelola</h1><p class="lead">PT Hydromart Kelola Profesional, biasa disebut Kelola, adalah perusahaan yang mengelola depot HYDROMART. Waralabanya ditawarkan oleh PT Indowater Air Minum.</p>`,
  ) +
  `<section class="kerja"><div class="w"><div><h2>Apa yang dikerjakan Kelola</h2><ul class="garis"><li>Mengelola depot milik sendiri.</li><li>Membantu operasional depot mitra.</li></ul><p>Per ${depotPer} ada ${jumlahDepot} depot HYDROMART yang buka, dikelola Kelola bersama mitra waralaba.</p>${button(ctx, 'tepi', '/depot', 'Lihat semua depot')}</div>${photo(ctx, 'Foto tim depot', 'f1 r43', 'timBojongLebar')}</div></section>` +
  `<section class="perlu"><div class="w"><h2>Ada perlu apa dengan kami?</h2><div class="dua"><article class="kartu tua"><h3>Ingin menjadi mitra waralaba?</h3><p>Waralaba HYDROMART ditawarkan oleh PT Indowater Air Minum. Isi formulir konsultasi, lalu tim kami menghubungi Anda.</p>${consult(ctx)}</article>` +
  `<article class="kartu muda"><h3>Ingin melamar kerja di depot?</h3><p>Hubungi kami untuk rekrutmen.</p>${emailOk(ctx.contactEmail) ? `<a class="btn biru" href="mailto:${esc(ctx.contactEmail)}">Kirim email ke ${esc(ctx.contactEmail)}</a>` : ''}</article></div></div></section>`;
