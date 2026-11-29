import { createHash } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { DOC_CSP, DOC_CSS, gonePage, quotePage, withdrawnPage, type QuoteView } from './page';

const view = (over: Partial<QuoteView> = {}): QuoteView => ({
  token: 'tok', kind: 'QUOTE', prospectusLabel: 'v1', sha: 'a'.repeat(64), note: null, earliestSignOn: '2026-12-15', validUntil: '2026-12-20', accepted: null, flash: null,
  items: [
    { type: 'HEADING', level: 2, text: 'Ringkasan <b>' },
    { type: 'FIGURE', claimId: 'c', figureKey: 'a.b.c', text: 'Modal Rp100.000.000.', sourceLabel: 'Prospektus: v1', prospectusLabel: 'v1', validTo: null },
  ],
  ...over,
});

describe('quote page', () => {
  it('renders the snapshot, escaped, with the fixed footer and no script', () => {
    const h = quotePage(view({ note: '<script>x</script>' }));
    expect(h).toContain('Ringkasan &lt;b&gt;');
    expect(h).toContain('Modal Rp100.000.000.');
    expect(h).toContain('bukan perjanjian dan bukan permintaan pembayaran');
    expect(h).toContain('prospektus v1');
    expect(h).toContain('Cap dokumen aaaaaaaaaaaa');
    expect(h).not.toMatch(/<script/i);
    expect(h).not.toContain('<b>');
    expect(h).toContain('action="/api/public/dok/terima"');
    expect(h).toContain('@media print');
  });
  it('says "sudah menerima" for an offer to an active partner, with no signing date and no cooling-off sentence', () => {
    const h = quotePage(view({ kind: 'UPSELL' }));
    expect(h).toContain('Tawaran tambahan Hydromart');
    expect(h).toContain('bukan persetujuan');
    expect(h).not.toContain('Tanda tangan perjanjian paling cepat');
    expect(h).not.toContain('14 hari');
    expect(quotePage(view())).toContain('Tanda tangan perjanjian paling cepat');
  });
  it('shows the receipt instead of the form once accepted, and the flash otherwise', () => {
    const done = quotePage(view({ accepted: { name: 'Budi', on: '2026-12-11' } }));
    expect(done).toContain('atas nama Budi');
    expect(done).not.toContain('<form');
    expect(quotePage(view({ flash: 'salah' }))).toContain('Empat digit terakhir atau nama belum sesuai');
    expect(quotePage(view({ flash: '<x>' }))).not.toContain('<x>');
  });
  it('has a CSP that allows nothing but its own hashed stylesheet', () => {
    const hash = createHash('sha256').update(DOC_CSS).digest('base64');
    expect(DOC_CSP).toContain(`style-src 'sha256-${hash}'`);
    expect(DOC_CSP.startsWith("default-src 'none'")).toBe(true);
    expect(quotePage(view())).toContain(`<style>${DOC_CSS}</style>`);
  });
  it('has fixed 404 and withdrawn pages', () => {
    expect(gonePage()).toContain('Tautan ini tidak berlaku');
    expect(withdrawnPage()).toContain('Penawaran ini sudah ditarik. Hubungi Sales.');
  });
});
