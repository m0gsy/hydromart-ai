// AI-25b: the public page of an invoice, a pure string renderer like the quote's (same CSP: no script, one hashed stylesheet,
// nothing loaded from anywhere). It reads only the frozen row. A PAID invoice shows as paid and no longer shows the account;
// a VOID one shows its number and nothing to pay. Printing is the browser's (the stylesheet has the print part).
import { longDate } from '@/lib/read/format';
import { esc } from '@/site/render';

import { INVOICE_KIND_TEXT } from './labels';
import { idr } from './invoice-rules';
import { doc } from './page';

export type InvoiceLineView = { role: string; label: string; claimText: string; sourceLabel: string; qty: number; unitIdr: number; amountIdr: number };
export type InvoiceView = {
  kind: string;
  status: string;
  number: string;
  billToName: string;
  billToCity: string;
  issueDate: string;
  dueOn: string;
  lines: readonly InvoiceLineView[];
  subtotalIdr: number;
  ppnBp: number;
  ppnIdr: number;
  totalIdr: number;
  taxInvoiceRef: string | null;
  prospectusLabel: string;
  sha: string;
  memo: string | null;
  bankName: string;
  accountNumber: string;
  accountHolder: string;
  sellerName: string;
  sellerNpwp: string | null;
  sellerAddress: string | null;
  paidOn: string | null;
  voidedOn: string | null;
};

const FOOTER = 'Dokumen ini adalah invoice, bukan faktur pajak dan bukan perjanjian. Angka berasal dari prospektus {label}. Tidak ada jaminan hasil usaha.';
const percentOf = (bp: number): string => `${bp / 100}`.replace('.', ',');

export function invoicePage(v: InvoiceView): string {
  const title = `Invoice ${v.number}`;
  if (v.status === 'VOID') {
    return doc(title, `<h1>${esc(title)}</h1><p class="info" role="alert">Invoice ini dibatalkan${v.voidedOn ? ` pada ${esc(longDate(v.voidedOn))}` : ''}. Tidak ada yang perlu dibayar. Hubungi Sales Hydromart bila ada pertanyaan.</p>`);
  }
  const amounts = v.lines.filter((l) => l.role === 'AMOUNT');
  const terms = v.lines.filter((l) => l.role === 'TERMS');
  const paid = v.status === 'PAID';
  return doc(
    title,
    `<h1>${esc(title)}</h1>` +
      `<p class="cap">${esc(INVOICE_KIND_TEXT[v.kind] ?? 'Invoice')}. Cap dokumen ${esc(v.sha.slice(0, 12))}.</p>` +
      (paid ? `<p class="info" role="status">${esc(`Lunas${v.paidOn ? ` pada ${longDate(v.paidOn)}` : ''}. Terima kasih.`)}</p>` : '') +
      `<h2>Dari</h2><p>${esc(v.sellerName)}${v.sellerNpwp ? `<br>${esc(`NPWP ${v.sellerNpwp}`)}` : ''}${v.sellerAddress ? `<br>${esc(v.sellerAddress)}` : ''}</p>` +
      `<h2>Kepada</h2><p>${esc(v.billToName)}<br>${esc(v.billToCity)}</p>` +
      `<p>${esc(`Tanggal terbit ${longDate(v.issueDate)}. Jatuh tempo ${longDate(v.dueOn)}.`)}</p>` +
      `<h2>Rincian</h2><ul>${amounts.map((l) => `<li>${esc(`${l.label}: ${l.qty} x ${idr(l.unitIdr)} = ${idr(l.amountIdr)}`)}<br><span class="cap">${esc(l.sourceLabel)}</span></li>`).join('')}</ul>` +
      `<p>${esc(`Subtotal ${idr(v.subtotalIdr)}.`)}</p>` +
      `<p>${esc(v.ppnBp > 0 ? `PPN ${percentOf(v.ppnBp)} persen ${idr(v.ppnIdr)}.` : 'PPN Rp0.')}${v.taxInvoiceRef ? esc(` Nomor seri faktur pajak ${v.taxInvoiceRef}.`) : ''}</p>` +
      `<p class="angka">${esc(`Total ${idr(v.totalIdr)}`)}</p>` +
      terms.map((l) => `<p>${esc(l.claimText)}</p><p class="cap">${esc(l.sourceLabel)}</p>`).join('') +
      (v.memo ? `<p>${esc(`Catatan: ${v.memo}`)}</p>` : '') +
      (paid
        ? ''
        : `<h2>Cara membayar</h2><p class="info">${esc(`Bayar hanya ke rekening resmi ini atas nama ${v.accountHolder}. Hydromart tidak meminta pembayaran ke rekening pribadi.`)}</p>` +
          `<p>${esc(`${v.bankName}, nomor rekening ${v.accountNumber}, atas nama ${v.accountHolder}.`)}<br>${esc(`Tulis ${v.number} pada berita transfer.`)}</p>`) +
      `<p class="cap">${esc(FOOTER.replace('{label}', v.prospectusLabel))}</p>` +
      `<p class="cap tidakcetak">Untuk menyimpan sebagai PDF, gunakan menu cetak peramban Anda.</p>`,
  );
}
