import { describe, expect, it } from 'vitest';

import { csvCell, exportRows, toCsv } from './export';
import { expiringClaims } from './read';

const NONE: never[] = [];
const cleared = [{ outcome: 'CLEARED', review: { reviewedOn: '2026-12-01', recordedAt: new Date('2026-12-01T00:00:00Z'), validUntil: null } }];
const row = (over: Record<string, unknown> = {}) => ({
  id: 'c1', category: 'KEUANGAN', text: '=Modal paket, "owner"', sourceKind: 'PROSPEKTUS', sourceRef: 'Bagian 4', sourceSha256: null, validFrom: '2026-12-01', validTo: null,
  status: 'APPROVED', figureKey: 'paket.owner.modal', prospectusVersion: { label: '2026-12' }, replacedBy: [{ id: 'c2' }], _count: { content: 3 }, legalItems: NONE,
  createdBy: 'must-not-leak', approvedBy: 'must-not-leak', ...over,
});
const db = (rows: unknown[]) => ({ claim: { findMany: async () => rows } }) as never;

describe('csvCell', () => {
  it('prefixes formula starters and quotes commas, quotes and newlines', () => {
    expect(csvCell('=SUM(A1)')).toBe("'=SUM(A1)");
    expect(csvCell('+1')).toBe("'+1");
    expect(csvCell('-1')).toBe("'-1");
    expect(csvCell('@x')).toBe("'@x");
    expect(csvCell('a,"b"')).toBe('"a,""b"""');
    expect(csvCell(null)).toBe('');
    expect(csvCell(3)).toBe('3');
  });
});

describe('exportRows and toCsv', () => {
  it('has a BOM, the fixed header, escaped cells, and no person ids', async () => {
    const csv = toCsv((await exportRows(db([row()]), { open: false, day: '2026-12-02' })).rows);
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(csv.slice(1).split('\r\n')[0]).toBe('id,kategori,teks,sumber_jenis,sumber_ref,sumber_sha256,versi_prospektus,kunci_angka,berlaku_dari,berlaku_sampai,status,status_hukum,dipakai_di_jumlah,diganti_oleh');
    expect(csv).toContain(`"'=Modal paket, ""owner"""`);
    expect(csv).toContain(',2026-12,paket.owner.modal,2026-12-01,,Disetujui,Belum ditinjau hukum,3,c2');
    expect(csv).not.toContain('must-not-leak');
  });

  it('keeps only claims not cleared when asked for the open ones', async () => {
    const rows = [row(), row({ id: 'c9', legalItems: cleared })];
    expect((await exportRows(db(rows), { open: true, day: '2026-12-02' })).rows.map((r) => r.id)).toEqual(['c1']);
    expect((await exportRows(db(rows), { open: false, day: '2026-12-02' })).rows.map((r) => r.id)).toEqual(['c1', 'c9']);
  });
});

describe('expiringClaims', () => {
  const live = [{ content: { status: 'TAYANG' } }, { content: { status: 'APPROVED' } }, { content: { status: 'DRAFT' } }];
  const c = (id: string, category: string, validTo: string | null) => ({ id, text: id, category, figureKey: null, validTo, content: live });

  it('applies 14 days to ordinary claims and 30 to legal-required ones, and counts live citations', async () => {
    const out = await expiringClaims(db([c('a', 'PRODUK', '2026-12-16'), c('b', 'PRODUK', '2026-12-17'), c('k', 'KEUANGAN', '2026-12-31'), c('z', 'KEUANGAN', '2027-01-02'), c('n', 'PRODUK', null)]), '2026-12-02');
    expect(out.map((e) => [e.id, e.left, e.cited])).toEqual([['a', 14, 2], ['k', 29, 2]]);
  });
});

describe('the cap', () => {
  it('counts kept rows, not read rows, and says when more existed', async () => {
    const all = [...Array.from({ length: 2600 }, (_, i) => row({ id: `x${i}`, legalItems: i < 1000 ? cleared : NONE }))];
    const paged = { claim: { findMany: async ({ skip, take }: { skip: number; take: number }) => all.slice(skip, skip + take) } } as never;
    const open = await exportRows(paged, { open: true, day: '2026-12-02' });
    expect(open.rows).toHaveLength(1600);
    expect(open.truncated).toBe(false);
    const every = await exportRows(paged, { open: false, day: '2026-12-02' });
    expect(every.rows).toHaveLength(2000);
    expect(every.truncated).toBe(true);
  });
});
