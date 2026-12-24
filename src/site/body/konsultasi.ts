// "/konsultasi": the form beside what happens after it is sent.
import { perusahaan } from '../content';
import { consultForm } from '../form';
import { rings, waButton, type BodyCtx } from '../parts';

const AFTER = [`Tim kami menghubungi Anda pada jam kerja, ${perusahaan.jamKerja}.`, 'Kami menjelaskan paket, prospektus dan langkah berikutnya.', 'Tim kami menilai lokasi yang Anda usulkan.'];

export const konsultasi = (ctx: BodyCtx): string =>
  `<section class="hero h-konsultasi">${rings('c-konsultasi')}<div class="w"><div class="kiri"><h1>Konsultasi kemitraan</h1><p class="sorot">Ceritakan rencana Anda.</p>` +
  `<p class="lead">Isi formulir ini, atau hubungi kami lewat WhatsApp. Konsultasi tanpa biaya dan tanpa kewajiban.</p>${waButton(ctx)}` +
  `<div class="sesudah"><h2>Setelah formulir terkirim</h2><ol>${AFTER.map((s, i) => `<li><span aria-hidden="true">${i + 1}</span><span>${s}</span></li>`).join('')}</ol></div></div>` +
  `<div class="kanan"><h2>Isi formulir konsultasi</h2>${consultForm(ctx)}</div></div></section>`;
