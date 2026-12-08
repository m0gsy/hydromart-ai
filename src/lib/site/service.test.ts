import { describe, expect, it, vi } from 'vitest';

import { decideVersion, publishVersion, retireVersion, saveVersion, startVersion, submitVersion } from './service';
import { siteVersionToken } from './rules';

const ID = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const WRITER = { sub: ID(1), role: 'MARKETING' };
const BOSS = { sub: ID(2), role: 'DIREKTUR' };
const marketing = { read: true, manage: false, stop: false, role: 'MARKETING' };
const direksi = { read: true, manage: true, stop: true, role: 'DIREKTUR' };
const finance = { read: true, manage: false, stop: false, role: 'FINANCE' };
const NOW = new Date('2026-12-10T03:00:00Z');
const C_PLAIN = ID(7);
const C_FIGURE = ID(8);

type Row = Record<string, unknown>;
const claimRow = (over: Row = {}) => ({
  id: C_PLAIN,
  text: 'Depot buka setiap hari.',
  category: 'PRODUK',
  figureKey: null,
  validFrom: '2026-01-01',
  validTo: null,
  status: 'APPROVED',
  sourceKind: 'DOKUMEN',
  sourceRef: 'SOP',
  prospectusVersion: null,
  legalItems: [],
  approvedAt: new Date('2026-12-01T00:00:00Z'),
  siteRisk: [] as Row[],
  ...over,
});
const figureClaim = (cleared = false) =>
  claimRow({
    id: C_FIGURE,
    text: 'Modal awal paket Owner Rp 150 juta.',
    category: 'KEUANGAN',
    figureKey: 'paket.owner.modal',
    legalItems: cleared ? [{ outcome: 'CLEARED', review: { reviewedOn: '2026-12-01', recordedAt: new Date('2026-12-01T00:00:00Z'), validUntil: null } }] : [],
  });

const version = (over: Row = {}) => ({
  id: ID(5),
  pageId: ID(4),
  number: 2,
  title: 'Peluang dan paket',
  metaTitle: 'Peluang',
  metaDescription: 'Paket kemitraan Hydromart.',
  blocks: [{ type: 'PARAGRAPH', text: 'Berikut paket untuk calon mitra.' }, { type: 'CLAIM', claimId: C_PLAIN }],
  status: 'DRAFT',
  createdBy: WRITER.sub,
  lastEditedBy: WRITER.sub,
  submittedBy: null,
  submittedAt: null,
  claims: [],
  ...over,
});

/** A fake database: versions by id, claims by the registry's own where clauses, and a log of the writes in order. */
function fakeDb(versions: Row[], claims: Row[] = [claimRow()]) {
  const byId = new Map(versions.map((v) => [v.id as string, v]));
  const log: string[] = [];
  const tx = {
    $queryRaw: vi.fn(async () => [{ id: ID(4) }]),
    sitePageVersion: {
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => byId.get(where.id) ?? null),
      findFirst: vi.fn(async ({ where }: { where: Row }) => {
        const all = [...byId.values()].filter((v) => v.pageId === where.pageId);
        const s = where.status as string | { in: string[] } | undefined;
        const hit = s === undefined ? all.sort((a, b) => (b.number as number) - (a.number as number))[0] : all.find((v) => (typeof s === 'string' ? v.status === s : s.in.includes(v.status as string)));
        return hit ?? null;
      }),
      create: vi.fn(async ({ data }: { data: Row }) => {
        const row = { id: ID(9), status: 'DRAFT', claims: [], ...data };
        byId.set(row.id, row);
        log.push(`create:${data.number}`);
        return row;
      }),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: Row }) => {
        log.push(`update:${where.id.slice(-1)}:${(data.status as string) ?? 'words'}`);
        return Object.assign(byId.get(where.id)!, data);
      }),
    },
    siteVersionClaim: {
      deleteMany: vi.fn(async () => {
        log.push('claims:delete');
        return { count: 0 };
      }),
      createMany: vi.fn(async ({ data }: { data: { claimId: string }[] }) => {
        log.push(`claims:${data.map((d) => d.claimId.slice(-1)).sort().join('')}`);
        return { count: data.length };
      }),
    },
    claim: {
      findMany: vi.fn(async ({ where }: { where: { id?: { in: string[] }; figureKey?: { in: string[] } } }) =>
        claims.filter((c) => (where.id ? where.id.in.includes(c.id as string) : true) && (where.figureKey ? where.figureKey.in.includes(c.figureKey as string) : true) && c.status === 'APPROVED'),
      ),
    },
  };
  return { db: { ...tx, $transaction: async (fn: (t: typeof tx) => unknown) => fn(tx) } as never, byId, log };
}
const cited = (c: Row) => ({ claim: { id: c.id, text: c.text, status: c.status, validFrom: c.validFrom, validTo: c.validTo, figureKey: c.figureKey } });
const token = (v: Row) => siteVersionToken(v as never, (v.claims as { claim: never }[]).map((x) => x.claim));
const input = (over: Row = {}) => ({ title: 'Peluang dan paket', metaTitle: 'Peluang', metaDescription: 'Paket kemitraan.', blocks: [{ type: 'PARAGRAPH', text: '' }], ...over });

describe('starting and saving a version', () => {
  it('starts a draft copy of the newest version, one unfinished version per page, for writers only', async () => {
    const f = fakeDb([version({ status: 'RETIRED' })]);
    expect(await startVersion(f.db, WRITER, finance, 'peluang')).toEqual({ ok: false, error: 'NOT_ALLOWED' });
    expect(await startVersion(f.db, WRITER, marketing, 'peluang')).toEqual({ ok: true, done: 'CREATED', id: ID(9) });
    expect(f.log).toEqual(['create:3']);
    expect(await startVersion(f.db, WRITER, marketing, 'peluang')).toEqual({ ok: false, error: 'OPEN_VERSION' });
  });

  it('saves a draft in place with an unfinished block, and refuses anything submitted', async () => {
    const f = fakeDb([version(), version({ id: ID(6), status: 'PENDING' })]);
    expect(await saveVersion(f.db, WRITER, finance, ID(5), input())).toEqual({ ok: false, error: 'NOT_ALLOWED' });
    expect(await saveVersion(f.db, WRITER, marketing, ID(5), input({ title: '' }))).toEqual({ ok: false, error: 'BAD_FIELDS' });
    expect(await saveVersion(f.db, WRITER, marketing, ID(5), input({ metaTitle: 'x'.repeat(61) }))).toEqual({ ok: false, error: 'BAD_FIELDS' });
    expect(await saveVersion(f.db, WRITER, marketing, ID(5), input({ blocks: [{ type: 'IMAGE' }] }))).toEqual({ ok: false, error: 'BAD_BLOCKS' });
    expect(await saveVersion(f.db, WRITER, marketing, ID(5), input({ blocks: [{ type: 'PARAGRAPH', text: 'Hasil dijamin.' }] }))).toEqual({ ok: false, error: 'BAD_WORDING' });
    expect(await saveVersion(f.db, WRITER, marketing, ID(6), input())).toEqual({ ok: false, error: 'WRONG_STATE' });
    expect(await saveVersion(f.db, BOSS, direksi, ID(5), input())).toEqual({ ok: true, done: 'SAVED', id: ID(5) });
    expect(f.byId.get(ID(5))).toMatchObject({ lastEditedBy: BOSS.sub, blocks: [{ type: 'PARAGRAPH', text: '' }] });
  });
});

describe('submitting a version', () => {
  it('writes the citations in the same transaction, before the status moves, resolving a figure key to its claim of the day', async () => {
    const blocks = [{ type: 'PARAGRAPH', text: 'Paket untuk calon mitra.' }, { type: 'CLAIM', claimId: C_PLAIN }, { type: 'FIGURE', figureKey: 'paket.owner.modal' }];
    const f = fakeDb([version({ blocks })], [claimRow(), figureClaim()]);
    expect(await submitVersion(f.db, WRITER, marketing, ID(5), NOW)).toEqual({ ok: true, done: 'SUBMITTED', id: ID(5) });
    expect(f.log).toEqual(['claims:delete', 'claims:78', 'update:5:PENDING']);
    expect(f.byId.get(ID(5))).toMatchObject({ status: 'PENDING', submittedBy: WRITER.sub, decidedBy: null, rejectNote: null });
  });

  it('is blocked, with its own code, by a figure key no approved claim holds today and by a claim that is not valid', async () => {
    const withFigure = version({ blocks: [{ type: 'FIGURE', figureKey: 'paket.owner.bep' }] });
    expect(await submitVersion(fakeDb([withFigure], [claimRow(), figureClaim()]).db, WRITER, marketing, ID(5), NOW)).toEqual({ ok: false, error: 'FIGURE_UNRESOLVED' });
    expect(await submitVersion(fakeDb([version()], [claimRow({ status: 'WITHDRAWN' })]).db, WRITER, marketing, ID(5), NOW)).toEqual({ ok: false, error: 'CLAIM_NOT_VALID' });
    expect(await submitVersion(fakeDb([version()], [claimRow({ validFrom: '2026-12-11' })]).db, WRITER, marketing, ID(5), NOW)).toEqual({ ok: false, error: 'CLAIM_NOT_VALID' });
    const f = fakeDb([withFigure], [claimRow(), figureClaim()]);
    await submitVersion(f.db, WRITER, marketing, ID(5), NOW);
    expect(f.log).toEqual([]);
  });

  it('refuses an unfinished draft, a stray number, forbidden wording and a state that is not DRAFT or REJECTED', async () => {
    const run = (over: Row) => submitVersion(fakeDb([version(over)]).db, WRITER, marketing, ID(5), NOW);
    expect(await run({ blocks: [{ type: 'PARAGRAPH', text: '' }] })).toEqual({ ok: false, error: 'BAD_BLOCKS' });
    expect(await run({ blocks: [] })).toEqual({ ok: false, error: 'BAD_BLOCKS' });
    expect(await run({ blocks: [{ type: 'PARAGRAPH', text: 'Balik modal 12 bulan.' }] })).toEqual({ ok: false, error: 'STRAY_NUMBER' });
    expect(await run({ title: 'Pasti untung' })).toEqual({ ok: false, error: 'BAD_WORDING' });
    expect(await run({ status: 'APPROVED' })).toEqual({ ok: false, error: 'WRONG_STATE' });
    expect(await submitVersion(fakeDb([version()]).db, WRITER, finance, ID(5), NOW)).toEqual({ ok: false, error: 'NOT_ALLOWED' });
  });

  it('turns a refusal of the database trigger into the same answer as a failed check', async () => {
    const f = fakeDb([version()]);
    (f.db as { sitePageVersion: { update: ReturnType<typeof vi.fn> } }).sitePageVersion.update.mockRejectedValueOnce(new Error('a site version cites a claim that is not approved and valid today'));
    expect(await submitVersion(f.db, WRITER, marketing, ID(5), NOW)).toEqual({ ok: false, error: 'CLAIM_NOT_VALID' });
  });
});

describe('what the database refuses', () => {
  it('answers OPEN_VERSION when a second unfinished version loses the race on the unique index', async () => {
    const f = fakeDb([version({ status: 'RETIRED' })]);
    (f.db as { sitePageVersion: { create: ReturnType<typeof vi.fn> } }).sitePageVersion.create.mockRejectedValueOnce(new Error('Unique constraint failed on site_page_versions_one_open'));
    expect(await startVersion(f.db, WRITER, marketing, 'peluang')).toEqual({ ok: false, error: 'OPEN_VERSION' });
  });

  it('lets any other trigger refusal surface instead of calling it a failed check', async () => {
    const f = fakeDb([version()]);
    (f.db as { sitePageVersion: { update: ReturnType<typeof vi.fn> } }).sitePageVersion.update.mockRejectedValueOnce(new Error('a site version cannot go from DRAFT to LIVE'));
    await expect(submitVersion(f.db, WRITER, marketing, ID(5), NOW)).rejects.toThrow(/cannot go from/);
  });
});

describe('deciding a version', () => {
  const pending = (over: Row = {}) => version({ status: 'PENDING', submittedBy: WRITER.sub, submittedAt: new Date('2026-12-09T00:00:00Z'), claims: [cited(claimRow())], ...over });

  it('lets a second manager approve with the token they saw, never the writer, submitter or last editor, and never a non-manager', async () => {
    const f = fakeDb([pending()]);
    const t = token(f.byId.get(ID(5))!);
    expect(await decideVersion(f.db, WRITER, direksi, ID(5), 'APPROVED', '', t, NOW)).toEqual({ ok: false, error: 'SAME_PERSON' });
    expect(await decideVersion(f.db, BOSS, marketing, ID(5), 'APPROVED', '', t, NOW)).toEqual({ ok: false, error: 'NOT_ALLOWED' });
    expect(await decideVersion(f.db, BOSS, direksi, ID(5), 'APPROVED', '', 'old', NOW)).toEqual({ ok: false, error: 'STALE' });
    expect(await decideVersion(f.db, BOSS, direksi, ID(5), 'APPROVED', '', t, NOW)).toEqual({ ok: true, done: 'APPROVED', id: ID(5) });
    expect(f.byId.get(ID(5))).toMatchObject({ status: 'APPROVED', decidedBy: BOSS.sub });
  });

  it('refuses to approve when a cited claim was withdrawn since, a draft, or an editor in between', async () => {
    const f = fakeDb([pending({ claims: [cited(claimRow({ status: 'WITHDRAWN' }))] })]);
    expect(await decideVersion(f.db, BOSS, direksi, ID(5), 'APPROVED', '', token(f.byId.get(ID(5))!), NOW)).toEqual({ ok: false, error: 'CLAIM_NOT_VALID' });
    expect(await decideVersion(fakeDb([version()]).db, BOSS, direksi, ID(5), 'APPROVED', '', '', NOW)).toEqual({ ok: false, error: 'WRONG_STATE' });
    const editor = fakeDb([pending({ lastEditedBy: BOSS.sub })]);
    expect(await decideVersion(editor.db, BOSS, direksi, ID(5), 'APPROVED', '', token(editor.byId.get(ID(5))!), NOW)).toEqual({ ok: false, error: 'SAME_PERSON' });
  });

  it('rejects with a note of 1 to 300 characters, whoever wrote it', async () => {
    const f = fakeDb([pending()]);
    expect(await decideVersion(f.db, WRITER, direksi, ID(5), 'REJECTED', ' ', '', NOW)).toEqual({ ok: false, error: 'NOTE_REQUIRED' });
    expect(await decideVersion(f.db, WRITER, direksi, ID(5), 'REJECTED', 'x'.repeat(301), '', NOW)).toEqual({ ok: false, error: 'NOTE_REQUIRED' });
    expect(await decideVersion(f.db, WRITER, direksi, ID(5), 'REJECTED', 'Perbaiki.', '', NOW)).toEqual({ ok: true, done: 'REJECTED', id: ID(5) });
    expect(f.byId.get(ID(5))).toMatchObject({ status: 'REJECTED', rejectNote: 'Perbaiki.' });
  });
});

describe('publishing and retiring', () => {
  const approved = (over: Row = {}) => version({ status: 'APPROVED', submittedBy: WRITER.sub, decidedBy: BOSS.sub, claims: [cited(claimRow())], ...over });
  const live = { id: ID(3), pageId: ID(4), number: 1, status: 'LIVE' };

  it('retires the previous LIVE version first and makes this one LIVE, in one transaction, for managers only', async () => {
    const f = fakeDb([approved(), live]);
    expect(await publishVersion(f.db, WRITER, marketing, ID(5), NOW)).toEqual({ ok: false, error: 'NOT_ALLOWED' });
    expect(await publishVersion(f.db, BOSS, direksi, ID(5), NOW)).toEqual({ ok: true, done: 'LIVE', id: ID(5) });
    expect(f.log).toEqual(['update:3:RETIRED', 'update:5:LIVE']);
    expect(f.byId.get(ID(3))).toMatchObject({ status: 'RETIRED', retiredBy: BOSS.sub, retiredNote: 'Diganti oleh versi 2.' });
    expect(f.byId.get(ID(5))).toMatchObject({ status: 'LIVE', liveFrom: NOW });
  });

  it('holds a legal-required claim until its legal review is cleared, and a claim that stopped being valid', async () => {
    const needsLegal = (cleared: boolean) => fakeDb([approved({ blocks: [{ type: 'FIGURE', figureKey: 'paket.owner.modal' }], claims: [cited(figureClaim(cleared))] })], [figureClaim(cleared)]);
    const blocked = needsLegal(false);
    expect(await publishVersion(blocked.db, BOSS, direksi, ID(5), NOW)).toEqual({ ok: false, error: 'NOT_CLEARED' });
    expect(blocked.log).toEqual([]);
    expect(await publishVersion(needsLegal(true).db, BOSS, direksi, ID(5), NOW)).toEqual({ ok: true, done: 'LIVE', id: ID(5) });
    const gone = fakeDb([approved({ claims: [cited(claimRow({ validTo: '2026-12-09' }))] })]);
    expect(await publishVersion(gone.db, BOSS, direksi, ID(5), NOW)).toEqual({ ok: false, error: 'CLAIM_NOT_VALID' });
    expect(await publishVersion(fakeDb([version()]).db, BOSS, direksi, ID(5), NOW)).toEqual({ ok: false, error: 'WRONG_STATE' });
  });

  it('publishes a price claim with no legal review on the current owner site risk, and not after a revoke, a re-approval or a review', async () => {
    const price = (over: Row = {}) => claimRow({ id: C_FIGURE, category: 'HARGA', figureKey: 'paket.owner.harga', ...over });
    const risk = (over: Row = {}) => ({ statementVersion: '2026-12-08', claimApprovedAt: new Date('2026-12-01T00:00:00Z'), revokedAt: null, ...over });
    const run = (c: Row) => publishVersion(fakeDb([approved({ blocks: [{ type: 'FIGURE', figureKey: 'paket.owner.harga' }], claims: [cited(c)] })], [c]).db, BOSS, direksi, ID(5), NOW);
    expect(await run(price({ siteRisk: [risk()] }))).toEqual({ ok: true, done: 'LIVE', id: ID(5) });
    expect(await run(price())).toEqual({ ok: false, error: 'NOT_CLEARED' });
    // Revoked rows are not read at all (the query asks for unrevoked ones); a stale version or another approval does not count.
    expect(await run(price({ siteRisk: [risk({ statementVersion: '2026-11-01' })] }))).toEqual({ ok: false, error: 'NOT_CLEARED' });
    expect(await run(price({ siteRisk: [risk()], approvedAt: new Date('2026-12-05T00:00:00Z') }))).toEqual({ ok: false, error: 'NOT_CLEARED' });
    const reviewed = { outcome: 'NOT_CLEARED', review: { reviewedOn: '2026-12-02', recordedAt: new Date('2026-12-02T00:00:00Z'), validUntil: null } };
    expect(await run(price({ siteRisk: [risk()], legalItems: [reviewed] }))).toEqual({ ok: false, error: 'NOT_CLEARED' });
  });

  it('retires a LIVE version with a reason, and only a LIVE one', async () => {
    const f = fakeDb([{ ...approved(), status: 'LIVE' }, approved({ id: ID(6) })]);
    expect(await retireVersion(f.db, BOSS, marketing, ID(5), 'Salah.', NOW)).toEqual({ ok: false, error: 'NOT_ALLOWED' });
    expect(await retireVersion(f.db, BOSS, direksi, ID(5), '  ', NOW)).toEqual({ ok: false, error: 'NOTE_REQUIRED' });
    expect(await retireVersion(f.db, BOSS, direksi, ID(6), 'Salah.', NOW)).toEqual({ ok: false, error: 'WRONG_STATE' });
    expect(await retireVersion(f.db, BOSS, direksi, ID(5), 'Salah.', NOW)).toEqual({ ok: true, done: 'RETIRED', id: ID(5) });
    expect(f.byId.get(ID(5))).toMatchObject({ status: 'RETIRED', retiredNote: 'Salah.', retiredBy: BOSS.sub });
  });
});
