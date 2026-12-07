import { readFileSync } from 'node:fs';

import { describe, expect, it, vi } from 'vitest';

import { scan } from '../../../scripts/repo-rules.mjs';
import { CLAIM_DONE, CLAIM_ERROR, EVENT_LABEL, STATUS_LABEL } from './labels';
import { claimProblem, COMPANY_BANNED_SQL, COMPANY_BANNED_TERMS, COMPANY_FACT_KEYS, COMPANY_TEXT_CHARS, isCompanyFact, claimVersion, expiryWindow, LEGAL_REQUIRED, legalState, mayDecideClaim, mayWriteClaim, type ClaimInput } from './rules';
import { approveClaim, createClaim, recordLegalReview, registerProspectusVersion, setEndDay, submitClaim, updateClaim, withdrawClaim, type ReviewInput } from './service';

const ID = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const WRITER = { sub: ID(1), role: 'MARKETING' };
const BOSS = { sub: ID(2), role: 'DIREKTUR' };
const marketing = { read: true, manage: false, stop: false, role: 'MARKETING' };
const direksi = { read: true, manage: true, stop: true, role: 'DIREKTUR' };
const finance = { read: true, manage: false, stop: false, role: 'FINANCE' };

const REAL: Record<string, string> = {
  'perusahaan.stpw': 'STPW PB-UMKU 912010986288800000009 (OSS, 22 Agustus 2023). Logo Waralaba Indonesia terdaftar WI-0016416-737.',
  'perusahaan.alamat': 'Jl. KH Noer Ali No. 1B, Jakasampurna, Bekasi Barat, Bekasi 17145.',
};
const ok = (over: Partial<ClaimInput> = {}): ClaimInput => ({
  text: 'Depot Hydromart buka setiap hari.',
  category: 'PRODUK',
  sourceKind: 'DOKUMEN',
  sourceRef: 'SOP depot versi 2026-11',
  sourceSha256: null,
  validFrom: '2026-12-01',
  validTo: null,
  ...over,
});

type Row = Record<string, unknown>;
/** A claim table in memory, with the few calls the service makes. */
function fakeDb(start: Row[] = []) {
  const rows = new Map<string, Row>(start.map((r) => [r.id as string, r]));
  const events: Row[] = [];
  const logs: Row[] = [];
  const versions = new Map<string, Row>();
  const reviews: Row[] = [];
  const items: Row[] = [];
  const queryRaw = vi.fn(async () => []);
  const tx = {
    $queryRaw: queryRaw,
    claim: {
      create: vi.fn(async ({ data }: { data: Row }) => {
        const row = { id: ID(9), status: 'DRAFT', submittedAt: null, ...data };
        rows.set(row.id as string, row);
        return row;
      }),
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => (rows.has(where.id) ? { ...rows.get(where.id) } : null)),
      count: vi.fn(async ({ where }: { where: { id: { in: string[] }; status: string } }) => where.id.in.filter((i) => rows.get(i)?.status === where.status).length),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: Row }) => Object.assign(rows.get(where.id)!, data)),
      updateMany: vi.fn(async ({ where, data }: { where: Row; data: Row }) => {
        const row = rows.get(where.id as string);
        if (!row || row.status !== where.status || ('submittedAt' in where && row.submittedAt !== where.submittedAt)) return { count: 0 };
        Object.assign(row, data);
        return { count: 1 };
      }),
    },
    prospectusVersion: {
      findUnique: vi.fn(async ({ where }: { where: { id?: string; label?: string } }) => [...versions.values()].find((v) => (where.id ? v.id === where.id : v.label === where.label)) ?? null),
      findFirst: vi.fn(async () => [...versions.values()].find((v) => v.supersededOn === null) ?? null),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: Row }) => Object.assign(versions.get(where.id)!, data)),
      create: vi.fn(async ({ data }: { data: Row }) => {
        const row = { id: ID(8), supersededOn: null, ...data };
        versions.set(row.id as string, row);
        return row;
      }),
    },
    legalReview: {
      create: vi.fn(async ({ data }: { data: Row }) => {
        const row = { id: ID(7), ...data };
        reviews.push(row);
        return row;
      }),
    },
    legalReviewItem: { create: vi.fn(async ({ data }: { data: Row }) => items.push(data)) },
    contentItem: { updateMany: vi.fn(async () => ({ count: 1 })) },
    claimEvent: { create: vi.fn(async ({ data }: { data: Row }) => events.push(data)) },
    agentWorkLog: { create: vi.fn(async ({ data }: { data: Row }) => logs.push(data)) },
  };
  const db = { ...tx, $transaction: async (fn: (t: typeof tx) => unknown) => fn(tx) };
  return { db: db as never, rows, versions, reviews, items, events, logs, queryRaw, posts: tx.contentItem.updateMany };
}
const draft = (over: Row = {}): Row => ({ id: ID(5), ...ok(), createdBy: WRITER.sub, status: 'DRAFT', submittedAt: null, ...over });

describe('claimProblem', () => {
  it('passes a plain claim and names the first thing wrong otherwise', () => {
    expect(claimProblem(ok())).toBeNull();
    expect(claimProblem(ok({ text: 'abc' }))).toBe('BAD_TEXT');
    expect(claimProblem(ok({ text: 'x'.repeat(281) }))).toBe('BAD_TEXT');
    expect(claimProblem(ok({ text: 'Pasti untung sejak bulan pertama.' }))).toBe('BAD_TEXT');
    for (const spaced of ['Pasti  untung', 'Pasti\nuntung', 'Pasti\u00a0untung', 'Pasti\t \u00a0untung']) expect(claimProblem(ok({ text: spaced + ' kok.' })), spaced).toBe('BAD_TEXT');
    expect(claimProblem(ok({ category: 'LAIN' }))).toBe('BAD_CATEGORY');
    expect(claimProblem(ok({ sourceRef: '' }))).toBe('BAD_SOURCE');
    expect(claimProblem(ok({ sourceSha256: 'xyz' }))).toBe('BAD_SOURCE');
    expect(claimProblem(ok({ validFrom: '2026-02-30' }))).toBe('BAD_DAYS');
    expect(claimProblem(ok({ validTo: '2026-11-30' }))).toBe('BAD_DAYS');
  });

  it('wants a prospectus or an HQ assumption behind a financial claim, and the label on an assumption', () => {
    expect(claimProblem(ok({ category: 'KEUANGAN', sourceKind: 'DOKUMEN' }))).toBe('FINANCE_SOURCE');
    expect(claimProblem(ok({ category: 'KEUANGAN', sourceKind: 'PENGUKURAN' }))).toBe('FINANCE_SOURCE');
    expect(claimProblem(ok({ category: 'KEUANGAN', sourceKind: 'PROSPEKTUS' }))).toBe('NO_VERSION');
    expect(claimProblem(ok({ category: 'KEUANGAN', sourceKind: 'PROSPEKTUS', prospectusVersionId: ID(8) }))).toBeNull();
    expect(claimProblem(ok({ category: 'KEUANGAN', sourceKind: 'ASUMSI_HQ' }))).toBe('ASSUMPTION_LABEL');
    expect(claimProblem(ok({ category: 'KEUANGAN', sourceKind: 'ASUMSI_HQ', text: 'Asumsi HQ: balik modal dalam 30 bulan.' }))).toBeNull();
  });

  it('holds the text of a company fact: no percent, no money or return word, STPW text starts with STPW; the two real texts pass', () => {
    const at = (figureKey: string, text: string) => claimProblem(ok({ category: 'LAINNYA', sourceKind: 'DOKUMEN', figureKey, prospectusVersionId: null, text }));
    expect(at('perusahaan.stpw', REAL['perusahaan.stpw']!)).toBeNull();
    expect(at('perusahaan.alamat', REAL['perusahaan.alamat']!)).toBeNull();
    for (const word of COMPANY_BANNED_TERMS) {
      for (const sample of [`Jl. Contoh 1 ${word} Bogor.`, `Jl. Contoh 1 ${word.toUpperCase()} Bogor.`]) expect(['BAD_TEXT', 'BAD_COMPANY_TEXT'], sample).toContain(at('perusahaan.alamat', sample)); // BAD_TEXT: the general content rules refuse some words first
    }
    for (const text of ['Jl. Contoh 1, bagi  hasil 30 persen.', 'Jl. Contoh 1, 30% per bulan.', 'Jl. Contoh 1, Rp 10 juta.', 'Jl. Contoh 1, bagi hasil.', 'Jl. Contoh 1, balik modal.']) expect(at('perusahaan.alamat', text), text).toBe('BAD_COMPANY_TEXT');
    // a longer word that only contains a banned one passes: "Rpa", "omsetan"
    expect(at('perusahaan.alamat', 'Jl. Rpa Raya No. 3, Bogor.')).toBeNull();
    expect(at('perusahaan.alamat', 'Jl. Omsetan No. 3, Bogor.')).toBeNull();
    expect(at('perusahaan.stpw', 'PB-UMKU 912010986288800000009')).toBe('BAD_COMPANY_TEXT'); // no STPW prefix
    expect(at('perusahaan.stpw', 'stpw PB-UMKU 912010986288800000009')).toBe('BAD_COMPANY_TEXT'); // case-sensitive
    expect(at('perusahaan.stpw', 'STPW PB-UMKU 9120, laba 10%')).toBe('BAD_COMPANY_TEXT');
    // a digit or a sign touching the word, a joined phrase, an amount with separators, a word not in plain ASCII
    const zw = String.fromCharCode(0x200b);
    const cyrO = String.fromCharCode(0x43e);
    const wideRp = String.fromCharCode(0xff32, 0xff50);
    for (const text of ['STPW 123 Mitra dapat 50jt/bulan.', 'STPW 123, Rp5.000.000.', 'STPW 123, 5juta.', 'STPW 123, 20rb.', 'STPW 123, bagi-hasil.', 'STPW 123, bagihasil.', 'STPW 123, profit tiap bulan.', 'STPW 123, cuan.', 'STPW 123, 50.000.000 sebulan.', 'STPW 123, 5 000 000 sebulan.', 'STPW 123, jutaan.', 'STPW 123, royalti.', 'STPW 123, 5 USD.', 'STPW 123, $500.', `STPW 123, mo${zw}dal.`, `STPW 123, m${cyrO}dal.`, `STPW 123, ${wideRp} 5.`, 'STPW 123; modal.'])
      expect(at('perusahaan.stpw', text), text).toBe('BAD_COMPANY_TEXT');
    expect(at('perusahaan.alamat', 'Jl. Contoh 1, 5000000 Bogor.')).toBe('BAD_COMPANY_TEXT'); // six digits or more
    expect(at('perusahaan.alamat', 'Jl. Contoh 1, Bogor 16111.')).toBeNull(); // a postal code has five
    expect(CLAIM_ERROR.BAD_COMPANY_TEXT).toMatch(/STPW/);
  });

  it('keeps the migration, the video SQL and the TS text rules in step', () => {
    const sql = readFileSync('prisma/migrations/20261218100000_company_facts/migration.sql', 'utf8');
    for (const key of COMPANY_FACT_KEYS) expect(sql, key).toContain(`'${key}'`);
    expect(sql).toContain(`'${COMPANY_TEXT_CHARS}'`);
    expect(sql).toContain(`'${COMPANY_BANNED_SQL}'`);
    const tayang = readFileSync('src/lib/content/service.ts', 'utf8');
    for (const key of COMPANY_FACT_KEYS) expect(tayang, key).toContain(`'${key}'`);
  });

  it('holds the shape of a company fact (STPW, registered address): LAINNYA, DOKUMEN, no prospectus version', () => {
    for (const figureKey of COMPANY_FACT_KEYS) {
      const fact = (over: Partial<ClaimInput>) => ok({ category: 'LAINNYA', sourceKind: 'DOKUMEN', figureKey, prospectusVersionId: null, text: REAL[figureKey], ...over });
      expect(claimProblem(fact({}))).toBeNull();
      expect(claimProblem(fact({ category: 'KEUANGAN' }))).toBe('FINANCE_SOURCE'); // refused earlier, as a finance claim without a prospectus
      for (const category of ['KEMITRAAN', 'HARGA', 'PRODUK']) expect(claimProblem(fact({ category })), category).toBe('BAD_FIGURE');
      expect(claimProblem(fact({ sourceKind: 'PENGUKURAN' }))).toBe('BAD_FIGURE');
      expect(claimProblem(fact({ sourceKind: 'PROSPEKTUS', prospectusVersionId: ID(8) }))).toBe('BAD_FIGURE');
      expect(claimProblem(fact({ prospectusVersionId: ID(8) }))).toBe('BAD_SOURCE'); // a version on a DOKUMEN claim
    }
    // every other key keeps the old rule: a LAINNYA / DOKUMEN figure is refused
    expect(claimProblem(ok({ category: 'LAINNYA', sourceKind: 'DOKUMEN', figureKey: 'perusahaan.npwp' }))).toBe('BAD_FIGURE');
    // an old-shape row with a company key is refused too (the database reserves the keys)
    expect(claimProblem(ok({ category: 'HARGA', sourceKind: 'ASUMSI_HQ', figureKey: 'perusahaan.stpw', text: 'Asumsi HQ: harga.' }))).toBe('BAD_FIGURE');
  });
  it('holds the shape of an official figure', () => {
    const fig = (over: Partial<ClaimInput>) => ok({ category: 'KEUANGAN', sourceKind: 'PROSPEKTUS', figureKey: 'paket.owner.modal', prospectusVersionId: ID(8), ...over });
    expect(claimProblem(fig({}))).toBeNull();
    expect(claimProblem(fig({ category: 'HARGA' }))).toBeNull();
    expect(claimProblem(fig({ category: 'KEMITRAAN' }))).toBeNull();
    for (const key of ['Paket', 'p', '1paket', 'paket modal', 'paket-modal', 'a'.repeat(62)]) expect(claimProblem(fig({ figureKey: key })), key).toBe('BAD_FIGURE');
    expect(claimProblem(fig({ category: 'PRODUK' }))).toBe('BAD_FIGURE');
    expect(claimProblem(fig({ sourceKind: 'DOKUMEN', category: 'HARGA', prospectusVersionId: null }))).toBe('BAD_FIGURE');
    expect(claimProblem(fig({ prospectusVersionId: null }))).toBe('NO_VERSION');
    expect(claimProblem(fig({ sourceKind: 'ASUMSI_HQ', prospectusVersionId: null, text: 'Asumsi HQ: modal 100 juta.' }))).toBeNull();
    expect(claimProblem(ok({ prospectusVersionId: ID(8) }))).toBe('BAD_SOURCE');
  });

  it('tells who may write and who may decide', () => {
    expect(mayWriteClaim(marketing)).toBe(true);
    expect(mayWriteClaim(direksi)).toBe(true);
    expect(mayWriteClaim(finance)).toBe(false);
    expect(mayDecideClaim(marketing)).toBe(false);
    expect(mayDecideClaim(direksi)).toBe(true);
  });

  it('keeps the words of the screens inside the house rules', () => {
    for (const text of [...Object.values(CLAIM_ERROR), ...Object.values(CLAIM_DONE)]) expect(scan('labels.txt', text)).toEqual([]);
  });
});

describe('the claim service', () => {
  it('creates a draft with its first event, for Marketing only', async () => {
    const { db, events } = fakeDb();
    expect(await createClaim(db, WRITER, finance, ok())).toEqual({ ok: false, error: 'NOT_ALLOWED' });
    expect(await createClaim(db, WRITER, marketing, ok({ text: 'x' }))).toEqual({ ok: false, error: 'BAD_TEXT' });
    expect(await createClaim(db, WRITER, marketing, ok())).toMatchObject({ ok: true, done: 'CREATED' });
    expect(events).toEqual([expect.objectContaining({ kind: 'CREATED', by: WRITER.sub })]);
  });

  it('edits a draft in place and refuses an approved claim', async () => {
    const { db, rows } = fakeDb([draft(), draft({ id: ID(6), status: 'APPROVED' })]);
    expect(await updateClaim(db, BOSS, marketing, ID(5), ok({ text: 'Teks baru yang sah.' }))).toMatchObject({ ok: true, done: 'SAVED' });
    expect(rows.get(ID(5))).toMatchObject({ text: 'Teks baru yang sah.', lastEditedBy: BOSS.sub });
    expect(await updateClaim(db, WRITER, marketing, ID(6), ok())).toEqual({ ok: false, error: 'WRONG_STATE' });
    expect(await updateClaim(db, WRITER, marketing, 'nope', ok())).toEqual({ ok: false, error: 'NO_CLAIM' });
  });

  it('submits once', async () => {
    const { db, events } = fakeDb([draft()]);
    expect(await submitClaim(db, WRITER, marketing, ID(5))).toMatchObject({ ok: true, done: 'SUBMITTED' });
    expect(await submitClaim(db, WRITER, marketing, ID(5))).toEqual({ ok: false, error: 'WRONG_STATE' });
    expect(events.filter((e) => e.kind === 'SUBMITTED')).toHaveLength(1);
  });

  const submitted = (over: Row = {}) => draft({ submittedAt: new Date('2026-12-01T01:00:00Z'), ...over });
  const v = (rows: Map<string, Row>, id = ID(5)) => claimVersion(rows.get(id) as never);

  it('is approved by a second person: not the writer, not the last editor, not a role without aiTeamManage', async () => {
    const { db, rows, events, logs, queryRaw } = fakeDb([submitted()]);
    expect(await approveClaim(db, WRITER, direksi, ID(5), v(rows))).toEqual({ ok: false, error: 'SAME_PERSON' });
    expect(await approveClaim(db, BOSS, marketing, ID(5), v(rows))).toEqual({ ok: false, error: 'NOT_ALLOWED' });
    rows.get(ID(5))!.lastEditedBy = BOSS.sub;
    expect(await approveClaim(db, BOSS, direksi, ID(5), v(rows))).toEqual({ ok: false, error: 'SAME_PERSON' });
    rows.get(ID(5))!.lastEditedBy = WRITER.sub;
    expect(await approveClaim(db, BOSS, direksi, ID(5), v(rows), new Date('2026-12-02T00:00:00Z'))).toMatchObject({ ok: true, done: 'APPROVED' });
    expect(rows.get(ID(5))).toMatchObject({ status: 'APPROVED', approvedBy: BOSS.sub });
    expect(events.map((e) => e.kind)).toEqual(['APPROVED']);
    expect(logs).toEqual([expect.objectContaining({ agentId: 'konten', kind: 'CLAIM_APPROVED', summary: `claim=${ID(5)}` })]);
    expect(queryRaw).toHaveBeenCalled(); // the row lock
    expect(await approveClaim(db, BOSS, direksi, ID(5), v(rows))).toEqual({ ok: false, error: 'WRONG_STATE' });
  });

  it('refuses a draft nobody submitted', async () => {
    const { db, rows } = fakeDb([draft()]);
    expect(await approveClaim(db, BOSS, direksi, ID(5), v(rows))).toEqual({ ok: false, error: 'WRONG_STATE' });
  });

  it('refuses the approval of a claim that changed after the approver opened it', async () => {
    const { db, rows } = fakeDb([submitted()]);
    const seen = v(rows);
    rows.get(ID(5))!.text = 'Teks yang sudah diubah orang lain.';
    expect(await approveClaim(db, BOSS, direksi, ID(5), seen)).toEqual({ ok: false, error: 'STALE' });
    expect(await approveClaim(db, BOSS, direksi, ID(5), '')).toEqual({ ok: false, error: 'STALE' });
    expect(await approveClaim(db, BOSS, direksi, ID(5), v(rows))).toMatchObject({ ok: true });
  });

  it('withdraws an approved claim with a reason, and nothing else', async () => {
    const { db, rows, events } = fakeDb([draft({ status: 'APPROVED', approvedBy: BOSS.sub }), draft({ id: ID(6) })]);
    expect(await withdrawClaim(db, BOSS, direksi, ID(5), '   ')).toEqual({ ok: false, error: 'REASON_REQUIRED' });
    expect(await withdrawClaim(db, BOSS, direksi, ID(5), 'x'.repeat(301))).toEqual({ ok: false, error: 'REASON_REQUIRED' });
    expect(await withdrawClaim(db, BOSS, marketing, ID(5), 'Salah')).toEqual({ ok: false, error: 'NOT_ALLOWED' });
    expect(await withdrawClaim(db, BOSS, direksi, ID(6), 'Salah')).toEqual({ ok: false, error: 'WRONG_STATE' });
    expect(await withdrawClaim(db, BOSS, direksi, ID(5), 'Harga berubah')).toMatchObject({ ok: true, done: 'WITHDRAWN' });
    expect(rows.get(ID(5))).toMatchObject({ status: 'WITHDRAWN', withdrawReason: 'Harga berubah' });
    expect(events).toEqual([expect.objectContaining({ kind: 'WITHDRAWN', note: 'Harga berubah' })]);
  });

  it('sends every approved, not yet live post that cites the claim back to REJECTED, in the same transaction', async () => {
    const { db, posts } = fakeDb([draft({ status: 'APPROVED', approvedBy: BOSS.sub })]);
    await withdrawClaim(db, BOSS, direksi, ID(5), 'Harga berubah', new Date('2026-12-02T00:00:00Z'));
    expect(posts).toHaveBeenCalledWith({
      where: { status: 'APPROVED', claims: { some: { claimId: ID(5) } } },
      data: { status: 'REJECTED', decidedBy: BOSS.sub, decidedAt: new Date('2026-12-02T00:00:00Z'), rejectNote: 'Klaim yang dikutip ditarik: ' + ID(5).slice(0, 8) },
    });
  });
});

describe('legal state and expiry', () => {
  const item = (outcome: string, reviewedOn: string, validUntil: string | null = null, at = '2026-12-01T00:00:00Z') => ({ outcome, reviewedOn, validUntil, recordedAt: new Date(at) });
  it('mirrors claim_legal_state: the newest review decides, CLEARED expires, CHANGES never counts as cleared', () => {
    expect(legalState([], '2026-12-02')).toBe('NONE');
    expect(legalState([item('CLEARED', '2026-12-01')], '2026-12-02')).toBe('CLEARED');
    expect(legalState([item('CLEARED', '2026-12-01', '2026-12-02')], '2026-12-02')).toBe('CLEARED');
    expect(legalState([item('CLEARED', '2026-12-01', '2026-12-02')], '2026-12-03')).toBe('EXPIRED');
    expect(legalState([item('CLEARED_WITH_CHANGES', '2026-12-01')], '2026-12-02')).toBe('CHANGES');
    expect(legalState([item('NOT_CLEARED', '2026-12-01')], '2026-12-02')).toBe('NOT_CLEARED');
    expect(legalState([item('NOT_CLEARED', '2026-11-01'), item('CLEARED', '2026-12-01')], '2026-12-02')).toBe('CLEARED');
    expect(legalState([item('CLEARED', '2026-12-01', null, '2026-12-01T01:00:00Z'), item('NOT_CLEARED', '2026-12-01', null, '2026-12-01T02:00:00Z')], '2026-12-02')).toBe('NOT_CLEARED');
  });
  it('needs a clearance for finance, partnership and figures only', () => {
    expect(LEGAL_REQUIRED({ category: 'KEUANGAN' })).toBe(true);
    expect(LEGAL_REQUIRED({ category: 'KEMITRAAN' })).toBe(true);
    expect(LEGAL_REQUIRED({ category: 'HARGA', figureKey: 'harga.galon' })).toBe(true);
    for (const category of ['PRODUK', 'HARGA', 'DUKUNGAN', 'LAINNYA']) expect(LEGAL_REQUIRED({ category })).toBe(false);
    for (const figureKey of COMPANY_FACT_KEYS) {
      expect(LEGAL_REQUIRED({ category: 'LAINNYA', figureKey })).toBe(false);
      expect(LEGAL_REQUIRED({ category: 'KEUANGAN', figureKey })).toBe(true);
    }
    expect(LEGAL_REQUIRED({ category: 'LAINNYA', figureKey: 'perusahaan.npwp' })).toBe(true);
    // the shape decides: an old-shape row with a company key stays an ordinary, legal-required figure
    expect(LEGAL_REQUIRED({ category: 'HARGA', figureKey: 'perusahaan.stpw' })).toBe(true);
    expect(isCompanyFact({ category: 'HARGA', figureKey: 'perusahaan.stpw' })).toBe(false);
    expect(isCompanyFact({ category: 'LAINNYA', figureKey: 'perusahaan.alamat' })).toBe(true);
  });
  it('warns 14 days ahead, 30 for a figure or a legal-required claim', () => {
    const plain = (validTo: string | null) => ({ category: 'PRODUK', validTo });
    expect(expiryWindow(plain('2026-12-16'), '2026-12-02')).toBe(14);
    expect(expiryWindow(plain('2026-12-17'), '2026-12-02')).toBeNull();
    expect(expiryWindow(plain('2026-12-15'), '2026-12-02')).toBe(13);
    expect(expiryWindow(plain('2026-12-02'), '2026-12-02')).toBe(0);
    expect(expiryWindow(plain('2026-12-01'), '2026-12-02')).toBeNull();
    expect(expiryWindow(plain(null), '2026-12-02')).toBeNull();
    expect(expiryWindow({ category: 'KEUANGAN', validTo: '2027-01-01' }, '2026-12-02')).toBe(30);
    expect(expiryWindow({ category: 'KEUANGAN', validTo: '2027-01-02' }, '2026-12-02')).toBeNull();
    expect(expiryWindow({ category: 'HARGA', figureKey: 'harga.galon', validTo: '2026-12-31' }, '2026-12-02')).toBe(29);
  });
});

describe('replacing, end days, versions and legal reviews', () => {
  const approvedOld = () => draft({ id: ID(4), status: 'APPROVED', approvedBy: BOSS.sub, validFrom: '2026-11-01' });
  const replacement = (over: Row = {}) => draft({ replacesId: ID(4), submittedAt: new Date('2026-12-01T01:00:00Z'), validFrom: '2026-12-02', ...over });
  const NOW = new Date('2026-12-02T03:00:00Z'); // 10.00 WIB, 2 Dec
  const seen = (rows: Map<string, Row>) => claimVersion(rows.get(ID(5)) as never);

  it('ends the old claim in the same approval when the replacement starts today or earlier', async () => {
    const { db, rows, events, posts } = fakeDb([approvedOld(), replacement()]);
    expect(await approveClaim(db, BOSS, direksi, ID(5), seen(rows), NOW)).toMatchObject({ ok: true, done: 'REPLACED' });
    expect(rows.get(ID(4))).toMatchObject({ status: 'WITHDRAWN', withdrawnBy: BOSS.sub, withdrawReason: `Diganti oleh ${ID(5).slice(0, 8)}` });
    expect(rows.get(ID(5))).toMatchObject({ status: 'APPROVED' });
    expect(events.map((e) => [e.claimId, e.kind])).toEqual([[ID(4), 'REPLACED'], [ID(5), 'REPLACED'], [ID(5), 'APPROVED']]);
    expect(posts).toHaveBeenCalledWith(expect.objectContaining({ where: { status: 'APPROVED', claims: { some: { claimId: ID(4) } } } }));
  });

  it('only gives the old claim an end day when the replacement starts later (a scheduled switch-over)', async () => {
    const { db, rows, events, posts } = fakeDb([approvedOld(), replacement({ validFrom: '2026-12-10' })]);
    expect(await approveClaim(db, BOSS, direksi, ID(5), seen(rows), NOW)).toMatchObject({ ok: true, done: 'REPLACED' });
    expect(rows.get(ID(4))).toMatchObject({ status: 'APPROVED', validTo: '2026-12-09' });
    expect(events).toContainEqual(expect.objectContaining({ claimId: ID(4), kind: 'END_DAY', note: 'tanpa batas -> 2026-12-09' }));
    expect(posts).not.toHaveBeenCalled();
  });

  it('keeps an earlier end day, and refuses a start that leaves the old claim no day', async () => {
    const a = fakeDb([{ ...approvedOld(), validTo: '2026-12-05' }, replacement({ validFrom: '2026-12-10' })]);
    await approveClaim(a.db, BOSS, direksi, ID(5), seen(a.rows), NOW);
    expect(a.rows.get(ID(4))).toMatchObject({ validTo: '2026-12-05' });
    const b = fakeDb([{ ...approvedOld(), validFrom: '2026-12-10' }, replacement({ validFrom: '2026-12-10' })]);
    expect(await approveClaim(b.db, BOSS, direksi, ID(5), seen(b.rows), NOW)).toEqual({ ok: false, error: 'BAD_DAYS' });
    expect(b.rows.get(ID(5))).toMatchObject({ status: 'DRAFT' });
  });

  it('refuses a replacement of a claim that is no longer approved, and the writer approving their own replacement', async () => {
    const gone = fakeDb([draft({ id: ID(4), status: 'WITHDRAWN' }), replacement()]);
    expect(await approveClaim(gone.db, BOSS, direksi, ID(5), seen(gone.rows), NOW)).toEqual({ ok: false, error: 'WRONG_STATE' });
    const own = fakeDb([approvedOld(), replacement()]);
    expect(await approveClaim(own.db, WRITER, direksi, ID(5), seen(own.rows), NOW)).toEqual({ ok: false, error: 'SAME_PERSON' });
    expect(own.rows.get(ID(4))).toMatchObject({ status: 'APPROVED' });
  });

  it('writes a draft only against a registered version and an approved claim to replace', async () => {
    const { db } = fakeDb([approvedOld(), draft({ id: ID(3), status: 'WITHDRAWN' })]);
    const fig = { category: 'KEUANGAN', sourceKind: 'PROSPEKTUS', figureKey: 'paket.owner.modal', prospectusVersionId: ID(8), text: 'Modal paket owner Rp100 juta.' };
    expect(await createClaim(db, WRITER, marketing, ok(fig))).toEqual({ ok: false, error: 'NO_VERSION' });
    expect(await createClaim(db, WRITER, marketing, ok({ replacesId: ID(3) }))).toEqual({ ok: false, error: 'WRONG_STATE' });
    expect(await createClaim(db, WRITER, marketing, ok({ replacesId: ID(2) }))).toEqual({ ok: false, error: 'NO_CLAIM' });
    expect(await createClaim(db, WRITER, marketing, ok({ replacesId: ID(4) }))).toMatchObject({ ok: true, done: 'CREATED' });
  });

  it('moves the end day of an approved claim: manage only, not before today or its start, an event with old and new', async () => {
    const { db, rows, events } = fakeDb([approvedOld(), draft()]);
    expect(await setEndDay(db, BOSS, marketing, ID(4), '2026-12-20', NOW)).toEqual({ ok: false, error: 'NOT_ALLOWED' });
    expect(await setEndDay(db, BOSS, direksi, ID(5), '2026-12-20', NOW)).toEqual({ ok: false, error: 'WRONG_STATE' });
    expect(await setEndDay(db, BOSS, direksi, ID(4), '2026-12-01', NOW)).toEqual({ ok: false, error: 'BAD_DAYS' });
    expect(await setEndDay(db, BOSS, direksi, ID(4), '2026-02-30', NOW)).toEqual({ ok: false, error: 'BAD_DAYS' });
    rows.get(ID(4))!.validTo = '2026-12-01'; // already over: it comes back only through a replacement
    expect(await setEndDay(db, BOSS, direksi, ID(4), '2026-12-20', NOW)).toEqual({ ok: false, error: 'EXPIRED' });
    rows.get(ID(4))!.validTo = null;
    expect(await setEndDay(db, BOSS, direksi, ID(4), '2026-12-20', NOW)).toMatchObject({ ok: true, done: 'END_DAY' });
    expect(rows.get(ID(4))).toMatchObject({ validTo: '2026-12-20' });
    expect(events).toEqual([expect.objectContaining({ kind: 'END_DAY', note: 'tanpa batas -> 2026-12-20' })]);
  });

  const SHA = 'a'.repeat(64);
  it('registers a version: the current one ends the day the new one is issued; a taken label or an earlier day is refused', async () => {
    const { db, versions } = fakeDb();
    const input = { label: '2026-11', sha256: SHA, issuedOn: '2026-11-01', note: '' };
    expect(await registerProspectusVersion(db, BOSS, marketing, input)).toEqual({ ok: false, error: 'NOT_ALLOWED' });
    expect(await registerProspectusVersion(db, BOSS, direksi, { ...input, sha256: 'xyz' })).toEqual({ ok: false, error: 'BAD_VERSION' });
    expect(await registerProspectusVersion(db, BOSS, direksi, { ...input, label: 'x'.repeat(41) })).toEqual({ ok: false, error: 'BAD_VERSION' });
    expect(await registerProspectusVersion(db, BOSS, direksi, input)).toMatchObject({ ok: true, done: 'VERSION_ADDED' });
    expect(await registerProspectusVersion(db, BOSS, direksi, input)).toEqual({ ok: false, error: 'LABEL_TAKEN' });
    expect(await registerProspectusVersion(db, BOSS, direksi, { ...input, label: 'lama', issuedOn: '2026-10-01' })).toEqual({ ok: false, error: 'BAD_DAYS' });
    const first = [...versions.values()][0]!;
    expect(await registerProspectusVersion(db, BOSS, direksi, { ...input, label: '2026-12', issuedOn: '2026-12-01' })).toMatchObject({ ok: true });
    expect(first.supersededOn).toBe('2026-12-01');
  });

  it('words the new events for the history table, and keeps them out of the status filter', () => {
    for (const k of ['END_DAY', 'REPLACED', 'LEGAL']) {
      expect(EVENT_LABEL[k]).toBeTruthy();
      expect(STATUS_LABEL[k]).toBeUndefined();
    }
  });

  it('answers a coded error, not a crash, when two prospectus versions are registered at once', async () => {
    const racing = { $transaction: async () => { throw Object.assign(new Error('Unique constraint failed'), { code: 'P2002' }); } } as never;
    const input = { label: '2026-12', sha256: SHA, issuedOn: '2026-12-01', note: '' };
    expect(await registerProspectusVersion(racing, BOSS, direksi, input)).toEqual({ ok: false, error: 'VERSION_BUSY' });
    const broken = { $transaction: async () => { throw new Error('connection lost'); } } as never;
    await expect(registerProspectusVersion(broken, BOSS, direksi, input)).rejects.toThrow('connection lost');
  });

  const review = (over: Partial<ReviewInput> = {}): ReviewInput => ({
    reviewerName: 'Dr. Contoh',
    reviewerOrg: 'Firma Hukum',
    docRef: 'Opini 12/2026',
    docSha256: null,
    reviewedOn: '2026-12-01',
    validUntil: null,
    scopeNote: 'Klaim keuangan paket owner',
    items: [{ claimId: ID(4), outcome: 'CLEARED', note: '' }],
    ...over,
  });
  it('records a legal review of approved claims only, with a LEGAL event per claim', async () => {
    const { db, reviews, items, events } = fakeDb([approvedOld(), draft()]);
    expect(await recordLegalReview(db, BOSS, marketing, review(), NOW)).toEqual({ ok: false, error: 'NOT_ALLOWED' });
    expect(await recordLegalReview(db, BOSS, direksi, review({ items: [{ claimId: ID(5), outcome: 'CLEARED', note: '' }] }), NOW)).toEqual({ ok: false, error: 'WRONG_STATE' });
    expect(reviews).toEqual([]);
    expect(await recordLegalReview(db, BOSS, direksi, review(), NOW)).toMatchObject({ ok: true, done: 'REVIEWED' });
    expect(reviews).toEqual([expect.objectContaining({ reviewerName: 'Dr. Contoh', recordedBy: BOSS.sub })]);
    expect(items).toEqual([expect.objectContaining({ claimId: ID(4), outcome: 'CLEARED' })]);
    expect(events).toEqual([expect.objectContaining({ claimId: ID(4), kind: 'LEGAL', note: `${ID(7).slice(0, 8)} CLEARED` })]);
  });
  it('refuses a review from the future, an empty or doubled list, an unknown outcome and a valid-until before the review', async () => {
    const { db } = fakeDb([approvedOld()]);
    const bad = async (over: Partial<ReviewInput>) => recordLegalReview(db, BOSS, direksi, review(over), NOW);
    expect(await bad({ reviewedOn: '2026-12-03' })).toEqual({ ok: false, error: 'BAD_REVIEW' });
    expect(await bad({ items: [] })).toEqual({ ok: false, error: 'BAD_REVIEW' });
    expect(await bad({ items: [{ claimId: ID(4), outcome: 'CLEARED', note: '' }, { claimId: ID(4), outcome: 'CLEARED', note: '' }] })).toEqual({ ok: false, error: 'BAD_REVIEW' });
    expect(await bad({ items: [{ claimId: ID(4), outcome: 'MAYBE', note: '' }] })).toEqual({ ok: false, error: 'BAD_REVIEW' });
    expect(await bad({ validUntil: '2026-11-30' })).toEqual({ ok: false, error: 'BAD_REVIEW' });
    expect(await bad({ reviewerName: ' ' })).toEqual({ ok: false, error: 'BAD_REVIEW' });
  });
});
