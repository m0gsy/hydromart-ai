// AI-24b: the public page of a quote, a pure string renderer. It reads only the frozen snapshot (never live claims), has no
// script, and carries its own stylesheet (the site's plus a form and a print part), so the CSP can be `default-src 'none'`.
import { createHash } from 'node:crypto';

import { longDate } from '@/lib/read/format';
import { CSS } from '@/site/css';
import { esc } from '@/site/render';

import { KIND_TEXT } from './labels';
import type { SnapshotItem } from './rules';

const EXTRA = `
.kepala{padding:.75rem 1rem}.merek{display:inline-block}
.cap{color:#4B5260;font-size:.875rem}
.terima{border:1px solid #C9CDD4;padding:1rem;margin-top:2rem}
.terima label{display:block;margin-top:.75rem;font-weight:600}
.terima input{display:block;width:100%;max-width:22rem;min-height:44px;font:inherit;padding:.25rem .5rem;border:1px solid #16181D}
.terima button{margin-top:1rem;min-height:44px;padding:0 1rem;font:inherit;font-weight:700;background:#0B4F9C;color:#FFFFFF;border:0;cursor:pointer}
.info{border-left:4px solid #0B4F9C;padding:.25rem 1rem;margin-top:1rem}
@media print{.terima,.tidakcetak{display:none}body{font-size:11pt}}
`;
export const DOC_CSS = CSS + EXTRA;
const CSS_HASH = `'sha256-${createHash('sha256').update(DOC_CSS).digest('base64')}'`;

/** Strict: nothing is loaded from anywhere, the one inline style is hashed, the form posts to this origin only. */
export const DOC_CSP = `default-src 'none'; style-src ${CSS_HASH}; img-src data:; form-action 'self'; frame-ancestors 'none'; base-uri 'none'`;

const FOOTER = 'Dokumen ini adalah penawaran, bukan perjanjian dan bukan permintaan pembayaran. Angka berasal dari prospektus {label} dan asumsi HQ yang diberi label. Tidak ada jaminan hasil usaha.';

export const doc = (title: string, body: string): string =>
  `<!doctype html><html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="icon" href="data:,">` +
  `<title>${esc(title)}</title><meta name="robots" content="noindex,nofollow"><style>${DOC_CSS}</style></head>` +
  `<body><header class="kepala"><span class="merek">Hydromart</span></header><main>${body}</main></body></html>`;

/** The one page for an unknown, expired, revoked or locked link: the same words whatever the reason. */
export const gonePage = (): string => doc('Halaman tidak ditemukan', '<h1>Halaman tidak ditemukan</h1><p>Tautan ini tidak berlaku atau sudah berakhir. Hubungi Sales Hydromart untuk tautan baru.</p>');

export const withdrawnPage = (): string => doc('Penawaran ditarik', '<h1>Penawaran ini sudah ditarik</h1><p>Penawaran ini sudah ditarik. Hubungi Sales.</p>');

const item = (i: SnapshotItem): string => {
  switch (i.type) {
    case 'HEADING':
      return `<h${i.level}>${esc(i.text)}</h${i.level}>`;
    case 'PARAGRAPH':
      return `<p>${esc(i.text).replace(/\n/g, '<br>')}</p>`;
    case 'LIST':
      return `<ul>${i.items.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`;
    case 'STEPS':
      return `<ol class="langkah">${i.items.map((x) => `<li>${esc(x)}</li>`).join('')}</ol>`;
    default:
      return `<p class="angka">${esc(i.text)}</p><p class="cap">${esc(i.sourceLabel)}</p>`;
  }
};

export type QuoteView = {
  token: string;
  kind: string;
  items: readonly SnapshotItem[];
  prospectusLabel: string;
  sha: string;
  note: string | null;
  earliestSignOn: string;
  validUntil: string;
  accepted: { name: string; on: string } | null;
  /** Why the last form post did not take, from the query string: one of the FLASH keys. */
  flash: string | null;
};

export const FLASH: Record<string, string> = {
  salah: 'Empat digit terakhir atau nama belum sesuai. Periksa lagi.',
  singkat: 'Isi nama lengkap dan empat digit terakhir nomor WhatsApp Anda.',
};

export function quotePage(v: QuoteView): string {
  const title = KIND_TEXT[v.kind] ?? 'Penawaran';
  const form = v.accepted
    ? `<div class="terima"><p>${esc(`Penerimaan tercatat ${longDate(v.accepted.on)} atas nama ${v.accepted.name}.`)}</p></div>`
    : `<form class="terima" method="post" action="/api/public/dok/terima"><input type="hidden" name="token" value="${esc(v.token)}">` +
      `<h2>Saya sudah menerima dan membaca penawaran ini</h2>${v.flash && FLASH[v.flash] ? `<p class="info" role="alert">${esc(FLASH[v.flash]!)}</p>` : ''}` +
      `<label for="nama">Nama lengkap</label><input id="nama" name="name" maxlength="120" required autocomplete="name">` +
      `<label for="empat">Empat digit terakhir nomor WhatsApp Anda</label><input id="empat" name="last4" inputmode="numeric" pattern="[0-9]{4}" maxlength="4" required autocomplete="off">` +
      `<button type="submit">Kirim tanda terima</button></form>`;
  return doc(
    title,
    `<h1>${esc(title)} Hydromart</h1>` +
      `<p class="cap">Berlaku sampai ${esc(longDate(v.validUntil))}. Cap dokumen ${esc(v.sha.slice(0, 12))}.</p>` +
      v.items.map(item).join('') +
      (v.note ? `<p>${esc(`Catatan Sales: ${v.note}`)}</p>` : '') +
      (v.kind === 'UPSELL' ? '' : `<p>${esc(`Tanda tangan perjanjian paling cepat ${longDate(v.earliestSignOn)}.`)}</p>`) +
      form +
      `<p class="info">${v.kind === 'UPSELL' ? 'Menekan tombol di atas hanya mencatat bahwa Anda sudah menerima tawaran ini. Itu bukan persetujuan, bukan perjanjian, dan bukan pembayaran.' : 'Menekan tombol di atas hanya mencatat bahwa Anda menerima dokumen ini. Itu bukan perjanjian, bukan pembayaran, dan tidak memulai atau memperpendek masa 14 hari sejak prospektus diserahkan.'}</p>` +
      `<p class="cap">${esc(FOOTER.replace('{label}', v.prospectusLabel))}</p>` +
      `<p class="cap tidakcetak">Untuk menyimpan sebagai PDF, gunakan menu cetak peramban Anda.</p>`,
  );
}
