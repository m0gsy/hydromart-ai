// The Konsultasi form, on /konsultasi and at the foot of the Beranda. Fields, options, consent wording and version are the
// lead route's (src/lib/leads); the look is the design's. It stays hidden until the script has a token, with the closed copy
// and the no-JavaScript copy beside it; every field has a place under it for its own message.
import { CAPITAL, START_PLAN } from '@/lib/crm/labels';
import { FORM_CONSENT_TEXT, FORM_CONSENT_VERSION } from '@/lib/leads/consent-text';

import { perusahaan } from './content';
import { esc, type BodyCtx } from './parts';

const problem = (name: string): string => `<p class="galat" id="e-${name}" hidden></p>`;
const input = (name: string, label: string, extra: string): string =>
  `<div class="isian"><label for="f-${name}">${label}</label><input id="f-${name}" name="${name}" aria-describedby="e-${name}" ${extra}>${problem(name)}</div>`;
/** The chosen option comes first, as the design lists it. */
const select = (name: string, label: string, options: Record<string, string>, chosen: string): string =>
  `<div class="isian"><label for="f-${name}">${label}</label><select id="f-${name}" name="${name}" aria-describedby="e-${name}">${[chosen, ...Object.keys(options).filter((v) => v !== chosen)]
    .map((v) => `<option value="${esc(v)}"${v === chosen ? ' selected' : ''}>${esc(options[v] ?? '')}</option>`)
    .join('')}</select>${problem(name)}</div>`;
// Lokasi depot: required, no radio chosen at first (the server refuses "not answered").
const OWNERSHIP = [['OWNED', 'Sudah punya lokasi milik sendiri'], ['RENTED', 'Akan menyewa lokasi'], ['NONE', 'Belum punya lokasi']] as const;

export const consultForm = (ctx: Pick<BodyCtx, 'waNumber' | 'privacyUrl' | 'script'>): string =>
  `<div class="formulir${ctx.script ? ' muat' : ''}" id="konsul"><noscript><p class="kabar">Formulir ini memerlukan JavaScript. Aktifkan JavaScript, atau hubungi kami lewat WhatsApp.</p></noscript>` +
  `<div id="konsul-tutup" hidden><h3>Formulir belum dibuka.</h3><p>Pendaftaran calon mitra Hydromart belum dibuka. Silakan kembali lagi nanti.</p></div>` +
  `<p id="konsul-status" class="kabar" role="alert" tabindex="-1" hidden></p>` +
  `<form id="konsul-form" data-v="${esc(FORM_CONSENT_VERSION)}" novalidate hidden>` +
  `<div class="pasang">${input('fullName', 'Nama lengkap', 'type="text" autocomplete="name" maxlength="120"')}${input('phone', 'Nomor WhatsApp', 'type="tel" inputmode="tel" autocomplete="tel" maxlength="20" placeholder="08xx xxxx xxxx"')}</div>` +
  input('locationText', 'Kecamatan dan kota rencana depot', 'type="text" maxlength="120" minlength="3" autocomplete="off" placeholder="Contoh: Setu, Kab. Bekasi"') +
  `<div class="isian"><fieldset id="f-locationOwnership" tabindex="-1" aria-describedby="e-locationOwnership"><legend>Lokasi depot</legend>${OWNERSHIP.map(
    ([v, text]) => `<label class="pilih"><input type="radio" name="locationOwnership" value="${v}"><span>${text}</span></label>`,
  ).join('')}</fieldset>${problem('locationOwnership')}</div>` +
  `<div class="pasang">${select('capitalRange', 'Perkiraan dana', CAPITAL, 'UNKNOWN')}${select('startPlan', 'Rencana mulai', START_PLAN, 'UNDECIDED')}</div>` +
  `<div class="sembunyi" aria-hidden="true"><label for="f-kantor_url">Kantor</label><input id="f-kantor_url" name="kantor_url" tabindex="-1" autocomplete="off"></div>` +
  `<div class="setuju"><label for="f-consent"><input type="checkbox" id="f-consent" name="consent" aria-describedby="e-consent"><span>${esc(FORM_CONSENT_TEXT)}</span></label>${problem('consent')}${
    ctx.privacyUrl ? `<a class="taut" href="${esc(ctx.privacyUrl)}">Kebijakan privasi</a>` : ''
  }</div>` +
  `<button class="btn biru" type="submit" name="kirim">Jadwalkan konsultasi</button><p class="nota">Tim kami menghubungi Anda pada jam kerja, ${perusahaan.jamKerja}.</p></form></div>`;
