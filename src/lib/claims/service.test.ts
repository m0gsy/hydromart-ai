import { describe, expect, it, vi } from 'vitest';

import { scan } from '../../../scripts/repo-rules.mjs';
import { CLAIM_DONE, CLAIM_ERROR } from './labels';
import { claimProblem, claimVersion, mayDecideClaim, mayWriteClaim, type ClaimInput } from './rules';
import { approveClaim, createClaim, submitClaim, updateClaim, withdrawClaim } from './service';

const ID = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const WRITER = { sub: ID(1), role: 'MARKETING' };
const BOSS = { sub: ID(2), role: 'DIREKTUR' };
const marketing = { read: true, manage: false, stop: false, role: 'MARKETING' };
const direksi = { read: true, manage: true, stop: true, role: 'DIREKTUR' };
const finance = { read: true, manage: false, stop: false, role: 'FINANCE' };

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
  const queryRaw = vi.fn(async () => []);
  const tx = {
    $queryRaw: queryRaw,
    claim: {
      create: vi.fn(async ({ data }: { data: Row }) => {
        const row = { id: ID(9), status: 'DRAFT', submittedAt: null, ...data };
        rows.set(row.id as string, row);
        return row;
      }),
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => rows.get(where.id) ?? null),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: Row }) => Object.assign(rows.get(where.id)!, data)),
      updateMany: vi.fn(async ({ where, data }: { where: Row; data: Row }) => {
        const row = rows.get(where.id as string);
        if (!row || row.status !== where.status || ('submittedAt' in where && row.submittedAt !== where.submittedAt)) return { count: 0 };
        Object.assign(row, data);
        return { count: 1 };
      }),
    },
    contentItem: { updateMany: vi.fn(async () => ({ count: 1 })) },
    claimEvent: { create: vi.fn(async ({ data }: { data: Row }) => events.push(data)) },
    agentWorkLog: { create: vi.fn(async ({ data }: { data: Row }) => logs.push(data)) },
  };
  const db = { ...tx, $transaction: async (fn: (t: typeof tx) => unknown) => fn(tx) };
  return { db: db as never, rows, events, logs, queryRaw, posts: tx.contentItem.updateMany };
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
    expect(claimProblem(ok({ category: 'KEUANGAN', sourceKind: 'PROSPEKTUS' }))).toBeNull();
    expect(claimProblem(ok({ category: 'KEUANGAN', sourceKind: 'ASUMSI_HQ' }))).toBe('ASSUMPTION_LABEL');
    expect(claimProblem(ok({ category: 'KEUANGAN', sourceKind: 'ASUMSI_HQ', text: 'Asumsi HQ: balik modal dalam 30 bulan.' }))).toBeNull();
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
