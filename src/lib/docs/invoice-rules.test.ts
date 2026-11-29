import { describe, expect, it } from 'vitest';

import { invoicePage, type InvoiceView } from './invoice-page';
import { amountsIn, BOOKING_FEE_KEY, BOOKING_TERMS_KEY, dueOn, idr, invoiceHash, invoiceNumber, invoiceProblem, mayIssue, ppnOf, regularFrom, unitOf, type FeeClaim, type InvoiceInput } from './invoice-rules';

const claim = (over: Partial<FeeClaim> = {}): FeeClaim => ({ id: 'c1', text: 'Biaya waralaba Rp25.000.000 sekali bayar.', category: 'KEUANGAN', figureKey: null, sourceKind: 'PROSPEKTUS', sourceLabel: 'Prospektus: v1', prospectusLabel: 'v1', ...over });
const booking = claim({ id: 'b1', text: 'Biaya pendaftaran Rp2.500.000.', figureKey: BOOKING_FEE_KEY });
const terms = claim({ id: 'b2', text: 'Biaya pendaftaran dikembalikan bila perjanjian tidak jadi ditandatangani.', figureKey: BOOKING_TERMS_KEY });
const input = (over: Partial<InvoiceInput> = {}): InvoiceInput => ({
  kind: 'REGULAR', stage: 'NEGOTIATION', handover: { versionLabel: 'v1', handedOn: '2026-12-01' }, memo: null, today: '2026-12-15', amounts: [claim()], terms: [], ...over,
});

describe('amounts written in a claim', () => {
  it('reads dotted and plain rupiah, with or without a space, and ignores other numbers', () => {
    expect(amountsIn('Biaya Rp25.000.000 dan Rp 1500000, 14 hari, 3 depot')).toEqual([25_000_000, 1_500_000]);
    expect(amountsIn('tanpa angka rupiah')).toEqual([]);
    expect(amountsIn('Rp12.34')).toEqual([12]);
  });
  it('gives the one amount of a clear claim and null otherwise', () => {
    expect(unitOf('Biaya Rp25.000.000 sekali bayar.')).toBe(25_000_000);
    expect(unitOf('Rp5.000.000 untuk paket A, Rp7.000.000 untuk paket B')).toBeNull();
    expect(unitOf('Rp5.000.000 lalu sekali lagi Rp5.000.000')).toBe(5_000_000);
    expect(unitOf('tidak ada')).toBeNull();
  });
});

describe('money arithmetic', () => {
  it('rounds PPN to whole rupiah, half up, 0 by default', () => {
    expect(ppnOf(25_000_000, 0)).toBe(0);
    expect(ppnOf(25_000_000, 1100)).toBe(2_750_000);
    expect(ppnOf(1_005, 1100)).toBe(111); // 110.55
    expect(ppnOf(1, 1100)).toBe(0); // 0.11
    expect(ppnOf(5, 1000)).toBe(1); // 0.5 rounds up
  });
  it('writes rupiah with dots and the number the trigger writes', () => {
    expect(idr(0)).toBe('Rp0');
    expect(idr(999)).toBe('Rp999');
    expect(idr(25_000_000)).toBe('Rp25.000.000');
    expect(invoiceNumber('HKP', 2026, 1)).toBe('HKP/INV/2026/00001');
    expect(invoiceNumber('HKP', 2026, 123456)).toBe('HKP/INV/2026/123456');
  });
  it('counts the due day and the first regular day from calendar days (the exact day 14 counts)', () => {
    expect(dueOn('2026-12-20', 14)).toBe('2027-01-03');
    expect(regularFrom('2026-12-01')).toBe('2026-12-15');
  });
});

describe('invoiceProblem', () => {
  it('passes a regular invoice on exactly handover + 14 days, refuses the day before with the first day', () => {
    expect(invoiceProblem(input({ today: '2026-12-15' }))).toBeNull();
    expect(invoiceProblem(input({ today: '2026-12-14' }))).toEqual({ error: 'TOO_EARLY', on: '2026-12-15' });
  });
  it('lets the booking fee through before the 14 days, from its two claims only', () => {
    const early = { kind: 'BOOKING_FEE' as const, today: '2026-12-02', amounts: [booking], terms: [terms] };
    expect(invoiceProblem(input(early))).toBeNull();
    expect(invoiceProblem(input({ ...early, terms: [] }))).toEqual({ error: 'NO_BOOKING_CLAIM' });
    expect(invoiceProblem(input({ ...early, amounts: [claim()] }))).toEqual({ error: 'NO_BOOKING_CLAIM' });
    expect(invoiceProblem(input({ ...early, amounts: [booking, booking] }))).toEqual({ error: 'NO_BOOKING_CLAIM' });
    expect(invoiceProblem(input({ ...early, amounts: [{ ...booking, sourceKind: 'ASUMSI_HQ' }] }))).toEqual({ error: 'NO_BOOKING_CLAIM' });
  });
  it('keeps the booking claims out of a regular invoice, and assumptions and other categories too', () => {
    expect(invoiceProblem(input({ amounts: [booking] }))).toEqual({ error: 'NO_FEE_CLAIM' });
    expect(invoiceProblem(input({ amounts: [claim({ sourceKind: 'ASUMSI_HQ' })] }))).toEqual({ error: 'NO_FEE_CLAIM' });
    expect(invoiceProblem(input({ amounts: [claim({ category: 'HARGA' })] }))).toEqual({ error: 'NO_FEE_CLAIM' });
    expect(invoiceProblem(input({ amounts: [] }))).toEqual({ error: 'NO_FEE_CLAIM' });
    expect(invoiceProblem(input({ terms: [terms] }))).toEqual({ error: 'NO_FEE_CLAIM' });
  });
  it('needs a stage, an ACTIVE handover, a clean number-free memo, one clear amount and one prospectus', () => {
    expect(invoiceProblem(input({ stage: 'QUALIFIED' }))).toEqual({ error: 'INVOICE_STAGE' });
    expect(invoiceProblem(input({ stage: 'LOST' }))).toEqual({ error: 'INVOICE_STAGE' });
    expect(invoiceProblem(input({ stage: 'ONBOARDING' }))).toBeNull();
    expect(invoiceProblem(input({ handover: null }))).toEqual({ error: 'NO_ACTIVE_PROSPECTUS' });
    expect(invoiceProblem(input({ memo: 'transfer 3 hari' }))).toEqual({ error: 'BAD_NOTE' });
    expect(invoiceProblem(input({ memo: 'x'.repeat(201) }))).toEqual({ error: 'BAD_NOTE' });
    expect(invoiceProblem(input({ memo: 'Terima kasih' }))).toBeNull();
    expect(invoiceProblem(input({ amounts: [claim({ text: 'Biaya waralaba sesuai prospektus.' })] }))).toEqual({ error: 'BAD_AMOUNT' });
    expect(invoiceProblem(input({ amounts: [claim({ prospectusLabel: 'v0' })] }))).toEqual({ error: 'LABEL_MISMATCH', labels: ['v0', 'v1'] });
  });
});

describe('invoiceHash and roles', () => {
  const content = { kind: 'REGULAR', billToName: 'Budi', billToCity: 'Bekasi', prospectusLabel: 'v1', lines: [], subtotalIdr: 1, ppnBp: 0, ppnIdr: 0, totalIdr: 1, issueDate: '2026-12-15', dueOn: '2026-12-29', bank: 'B', accountNumber: '1', accountHolder: 'PT', sellerName: 'PT', taxInvoiceRef: null, memo: null };
  it('is the same for the same content and moves with any change', () => {
    expect(invoiceHash(content)).toBe(invoiceHash({ ...content }));
    expect(invoiceHash(content)).toMatch(/^[0-9a-f]{64}$/);
    expect(invoiceHash({ ...content, accountNumber: '2' })).not.toBe(invoiceHash(content));
  });
  it('lets Finance and SUPER_ADMIN issue, nobody else', () => {
    expect(mayIssue('FINANCE')).toBe(true);
    expect(mayIssue('SUPER_ADMIN')).toBe(true);
    expect(mayIssue('MARKETING')).toBe(false);
    expect(mayIssue('DIREKTUR')).toBe(false);
  });
});

describe('invoice page', () => {
  const view = (over: Partial<InvoiceView> = {}): InvoiceView => ({
    kind: 'BOOKING_FEE', status: 'ISSUED', number: 'HKP/INV/2026/00001', billToName: 'Budi <b>', billToCity: 'Bekasi', issueDate: '2026-12-02', dueOn: '2026-12-16',
    lines: [
      { role: 'AMOUNT', label: 'Biaya pendaftaran', claimText: 'Biaya pendaftaran Rp2.500.000.', sourceLabel: 'Prospektus: v1', qty: 1, unitIdr: 2_500_000, amountIdr: 2_500_000 },
      { role: 'TERMS', label: 'Ketentuan pengembalian', claimText: 'Dikembalikan bila perjanjian tidak jadi ditandatangani.', sourceLabel: 'Prospektus: v1', qty: 0, unitIdr: 0, amountIdr: 0 },
    ],
    subtotalIdr: 2_500_000, ppnBp: 0, ppnIdr: 0, totalIdr: 2_500_000, taxInvoiceRef: null, prospectusLabel: 'v1', sha: 'a'.repeat(64), memo: null,
    bankName: 'Bank Contoh', accountNumber: '1234567890', accountHolder: 'PT Hydromart Kelola Profesional', sellerName: 'PT Hydromart Kelola Profesional', sellerNpwp: null, sellerAddress: null, paidOn: null, voidedOn: null, ...over,
  });
  it('shows the lines, the totals, the refund wording, the official account and the warning, escaped, with no script', () => {
    const h = invoicePage(view());
    expect(h).toContain('Invoice HKP/INV/2026/00001');
    expect(h).toContain('Biaya pendaftaran: 1 x Rp2.500.000 = Rp2.500.000');
    expect(h).toContain('Total Rp2.500.000');
    expect(h).toContain('PPN Rp0.');
    expect(h).toContain('Dikembalikan bila perjanjian tidak jadi ditandatangani.');
    expect(h).toContain('Bayar hanya ke rekening resmi ini atas nama PT Hydromart Kelola Profesional');
    expect(h).toContain('Hydromart tidak meminta pembayaran ke rekening pribadi');
    expect(h).toContain('Bank Contoh, nomor rekening 1234567890');
    expect(h).toContain('bukan faktur pajak');
    expect(h).toContain('Budi &lt;b&gt;');
    expect(h).toContain('Cap dokumen aaaaaaaaaaaa');
    expect(h).toContain('@media print');
    expect(h).not.toMatch(/<script/i);
  });
  it('shows PPN with its rate and the faktur pajak serial when there is one', () => {
    const h = invoicePage(view({ ppnBp: 1100, ppnIdr: 275_000, totalIdr: 2_775_000, taxInvoiceRef: '010.000-26.00000001' }));
    expect(h).toContain('PPN 11 persen Rp275.000.');
    expect(h).toContain('Nomor seri faktur pajak 010.000-26.00000001.');
  });
  it('shows a paid invoice as paid without the account, and a void one as cancelled with nothing to pay', () => {
    const paid = invoicePage(view({ status: 'PAID', paidOn: '2026-12-05' }));
    expect(paid).toContain('Lunas pada');
    expect(paid).not.toContain('1234567890');
    const gone = invoicePage(view({ status: 'VOID', voidedOn: '2026-12-06' }));
    expect(gone).toContain('Invoice ini dibatalkan');
    expect(gone).not.toContain('1234567890');
    expect(gone).not.toContain('Rp2.500.000');
  });
});
