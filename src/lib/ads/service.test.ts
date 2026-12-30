import { afterEach, describe, expect, it, vi } from 'vitest';

import { scan } from '../../../scripts/repo-rules.mjs';
import { AD_DONE, AD_ERROR } from './labels';
import { adVersion, withBriefRule } from './rules';
import { createVariant, decideVariant, markEnded, markLive, saveGate, submitVariant, updateVariant, type AdInput } from './service';

const ID = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const WRITER = { sub: ID(1), role: 'MARKETING' };
const BOSS = { sub: ID(2), role: 'DIREKTUR' };
const marketing = { read: true, manage: false, stop: false, role: 'MARKETING' };
const direksi = { read: true, manage: true, stop: true, role: 'DIREKTUR' };
const finance = { read: true, manage: false, stop: false, role: 'FINANCE' };
const NOW = new Date('2026-12-12T03:00:00Z'); // 12 Dec, 10.00 WIB
const FORM_ENTITY = '3f1e2d4c-8b7a-4f60-9e21-5c4b3a291807';

const input = (over: Partial<AdInput> = {}): AdInput => ({
  campaignId: ID(5),
  format: 'GAMBAR',
  headline: 'Jadi calon mitra',
  primaryText: 'Depot buka setiap hari pukul 07.00. Hubungi tim kemitraan Hydromart.',
  description: '',
  cta: 'DAFTAR',
  destination: 'FORMULIR',
  metaFormId: '',
  visualBrief: 'Foto depot.',
  planStart: '2026-12-10',
  planEnd: '2026-12-31',
  claimIds: [ID(7)],
  ...over,
});
const claimRow = (over: Record<string, unknown> = {}) => ({ id: ID(7), text: 'Depot buka setiap hari pukul 07.00.', status: 'APPROVED', validFrom: '2026-12-01', validTo: null, ...over });
type Row = Record<string, unknown>;
const variant = (over: Row = {}, claim = claimRow()): Row => ({
  id: ID(9),
  campaignId: ID(5),
  code: 'a-k7m2xq',
  format: 'GAMBAR',
  headline: 'Jadi calon mitra',
  primaryText: 'Depot buka setiap hari pukul 07.00. Hubungi tim kemitraan Hydromart.',
  description: '',
  cta: 'DAFTAR',
  destination: 'FORMULIR',
  metaFormId: null,
  visualBrief: withBriefRule('Foto depot.'),
  planStart: '2026-12-10',
  planEnd: '2026-12-31',
  status: 'DRAFT',
  createdBy: WRITER.sub,
  submittedBy: WRITER.sub,
  lastEditedBy: WRITER.sub,
  submittedAt: null,
  liveOn: null,
  claims: [{ claim }],
  ...over,
});
const ver = (row: Row) => adVersion(row as never, (row.claims as { claim: never }[]).map((c) => c.claim));

function fakeDb(rows: Row[], extra: { gate?: Row | null; cleared?: boolean[]; campaign?: boolean; dup?: boolean; count?: number; clash?: number } = {}) {
  const byId = new Map(rows.map((r) => [r.id as string, r]));
  const logs: Row[] = [];
  const created: Row[] = [];
  let clashes = extra.clash ?? 0;
  const tx = {
    $queryRaw: vi.fn(async () => (extra.cleared ?? [true]).map((ok) => ({ ok }))),
    adCampaign: { findUnique: vi.fn(async () => (extra.campaign === false ? null : { id: ID(5) })) },
    adVariant: {
      create: vi.fn(async ({ data }: { data: Row }) => {
        if (clashes-- > 0) throw Object.assign(new Error('unique'), { code: 'P2002' });
        created.push(data);
        return { id: ID(9), ...data };
      }),
      count: vi.fn(async () => extra.count ?? 0),
      findFirst: vi.fn(async () => (extra.dup ? { id: ID(8) } : null)),
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => byId.get(where.id) ?? null),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: Row }) => Object.assign(byId.get(where.id)!, data)),
    },
    adVariantClaim: { deleteMany: vi.fn(async () => ({ count: 0 })), createMany: vi.fn(async () => ({ count: 1 })) },
    adGate: {
      findUnique: vi.fn(async () => (extra.gate === undefined ? { id: 1, legalReviewId: ID(3), legalConfirmedBy: ID(6), metaConfirmedBy: ID(4), metaAccountRef: '1234567890', legalReview: { validUntil: null } } : extra.gate)),
      update: vi.fn(async ({ data }: { data: Row }) => data),
    },
    legalReview: { findUnique: vi.fn(async ({ where }: { where: { id: string } }) => (where.id === ID(3) ? { validUntil: null } : where.id === ID(4) ? { validUntil: '2026-12-01' } : null)) },
    agentWorkLog: { create: vi.fn(async ({ data }: { data: Row }) => logs.push(data)) },
  };
  return { db: { ...tx, $transaction: async (fn: (t: typeof tx) => unknown) => fn(tx) } as never, byId, logs, created, tx };
}

afterEach(() => vi.unstubAllEnvs());

describe('createVariant', () => {
  it('saves a draft by a person with the fixed brief line, an a- code and the claims', async () => {
    const f = fakeDb([]);
    expect(await createVariant(f.db, WRITER, marketing, input())).toEqual({ ok: true, done: 'CREATED', id: ID(9) });
    expect(f.created[0]).toMatchObject({ author: 'PERSON', createdBy: WRITER.sub, lastEditedBy: WRITER.sub, metaFormId: null, claims: { create: [{ claimId: ID(7) }] } });
    expect(String(f.created[0]!.code)).toMatch(/^a-[23456789abcdefghjkmnpqrstuvwxyz]{6}$/);
    expect(String(f.created[0]!.visualBrief)).toMatch(/Gunakan foto asli dari tim/);
  });

  it('refuses a role that does not write, a long headline, a 4th claim, a bad day, video, and a Meta form without its id', async () => {
    const f = fakeDb([]);
    expect(await createVariant(f.db, WRITER, finance, input())).toEqual({ ok: false, error: 'NOT_ALLOWED' });
    expect(await createVariant(f.db, WRITER, marketing, input({ headline: 'a'.repeat(41) }))).toEqual({ ok: false, error: 'BAD_FIELDS' });
    expect(await createVariant(f.db, WRITER, marketing, input({ primaryText: 'a'.repeat(501) }))).toEqual({ ok: false, error: 'BAD_FIELDS' });
    expect(await createVariant(f.db, WRITER, marketing, input({ description: 'a'.repeat(31) }))).toEqual({ ok: false, error: 'BAD_FIELDS' });
    expect(await createVariant(f.db, WRITER, marketing, input({ claimIds: [ID(1), ID(2), ID(3), ID(4)] }))).toEqual({ ok: false, error: 'BAD_FIELDS' });
    expect(await createVariant(f.db, WRITER, marketing, input({ planEnd: '2026-12-09' }))).toEqual({ ok: false, error: 'BAD_DAY' });
    expect(await createVariant(f.db, WRITER, marketing, input({ format: 'VIDEO' }))).toEqual({ ok: false, error: 'BAD_FIELDS' });
    expect(await createVariant(f.db, WRITER, marketing, input({ destination: 'FORMULIR_META' }))).toEqual({ ok: false, error: 'BAD_FIELDS' });
    expect(await createVariant(f.db, WRITER, marketing, input({ metaFormId: '12345' }))).toEqual({ ok: false, error: 'BAD_FIELDS' });
    expect(f.created).toHaveLength(0);
  });

  it('refuses a duplicate, a 21st variant, and an unknown campaign; retries a clash on the code', async () => {
    expect(await createVariant(fakeDb([], { dup: true }).db, WRITER, marketing, input())).toEqual({ ok: false, error: 'DUPLICATE' });
    expect(await createVariant(fakeDb([], { count: 20 }).db, WRITER, marketing, input())).toEqual({ ok: false, error: 'TOO_MANY' });
    expect(await createVariant(fakeDb([], { count: 19 }).db, WRITER, marketing, input())).toMatchObject({ ok: true });
    expect(await createVariant(fakeDb([], { campaign: false }).db, WRITER, marketing, input())).toEqual({ ok: false, error: 'NO_CAMPAIGN' });
    const f = fakeDb([], { clash: 2 });
    expect(await createVariant(f.db, WRITER, marketing, input())).toMatchObject({ ok: true });
    expect(f.tx.adVariant.create).toHaveBeenCalledTimes(3);
  });
});

describe('updateVariant', () => {
  it('edits a draft in place and refuses a submitted one or another campaign', async () => {
    const f = fakeDb([variant(), variant({ id: ID(8), status: 'PENDING' })]);
    expect(await updateVariant(f.db, BOSS, marketing, ID(9), input({ headline: 'Baru' }))).toEqual({ ok: true, done: 'SAVED', id: ID(9) });
    expect(f.byId.get(ID(9))).toMatchObject({ headline: 'Baru', lastEditedBy: BOSS.sub });
    expect(await updateVariant(f.db, WRITER, marketing, ID(8), input())).toEqual({ ok: false, error: 'WRONG_STATE' });
    expect(await updateVariant(f.db, WRITER, marketing, ID(9), input({ campaignId: ID(6) }))).toEqual({ ok: false, error: 'BAD_FIELDS' });
  });
});

describe('submitVariant', () => {
  it('needs a usable destination, then moves a draft to PENDING', async () => {
    const f = fakeDb([variant()]);
    expect(await submitVariant(f.db, WRITER, marketing, ID(9), NOW)).toEqual({ ok: false, error: 'BAD_DESTINATION' });
    vi.stubEnv('LEAD_FORM_LEGAL_ENTITY_ID', FORM_ENTITY);
    expect(await submitVariant(f.db, WRITER, marketing, ID(9), NOW)).toEqual({ ok: true, done: 'SUBMITTED', id: ID(9) });
    expect(f.byId.get(ID(9))).toMatchObject({ status: 'PENDING', submittedBy: WRITER.sub, submittedAt: NOW });
  });

  it.each([
    ['a withdrawn claim', { claims: [{ claim: claimRow({ status: 'WITHDRAWN' }) }] }, 'CLAIM_NOT_VALID'],
    ['no claim', { claims: [] }, 'NO_CLAIM'],
    ['a stray number', { primaryText: 'Buka pukul 08.00.' }, 'STRAY_NUMBER'],
    ['a banned phrase', { primaryText: 'Usaha tanpa modal pukul 07.00.' }, 'BAD_WORDING'],
    ['a claim ending before the last day', { claims: [{ claim: claimRow({ validTo: '2026-12-20' }) }] }, 'CLAIM_NOT_VALID'],
    ['a too long headline', { headline: 'a'.repeat(41) }, 'BAD_FIELDS'],
  ] as const)('refuses %s', async (_name, over, error) => {
    vi.stubEnv('LEAD_FORM_LEGAL_ENTITY_ID', FORM_ENTITY);
    const f = fakeDb([variant(over as Row)]);
    expect(await submitVariant(f.db, WRITER, marketing, ID(9), NOW)).toEqual({ ok: false, error });
    expect(f.byId.get(ID(9))!.status).toBe('DRAFT');
  });
});

describe('decideVariant', () => {
  const pending = (over: Row = {}) => variant({ status: 'PENDING', submittedBy: WRITER.sub, submittedAt: NOW, ...over });
  const setup = () => vi.stubEnv('LEAD_FORM_LEGAL_ENTITY_ID', FORM_ENTITY);

  it('approves for a second person with the version they saw, and writes the work log', async () => {
    setup();
    const row = pending();
    const f = fakeDb([row]);
    expect(await decideVariant(f.db, BOSS, direksi, ID(9), 'APPROVED', '', ver(row), NOW)).toEqual({ ok: true, done: 'APPROVED', id: ID(9) });
    expect(f.byId.get(ID(9))).toMatchObject({ status: 'APPROVED', decidedBy: BOSS.sub });
    expect(f.logs[0]).toMatchObject({ agentId: 'iklan', kind: 'AD_APPROVED', summary: `variant=${ID(9)}` });
  });

  it('refuses the writer, the submitter and the last editor, a stale version and a role without manage', async () => {
    setup();
    const row = pending({ createdBy: null, lastEditedBy: ID(4) });
    const f = fakeDb([row]);
    expect(await decideVariant(f.db, { sub: WRITER.sub, role: 'DIREKTUR' }, direksi, ID(9), 'APPROVED', '', ver(row), NOW)).toEqual({ ok: false, error: 'SAME_PERSON' });
    expect(await decideVariant(f.db, { sub: ID(4), role: 'DIREKTUR' }, direksi, ID(9), 'APPROVED', '', ver(row), NOW)).toEqual({ ok: false, error: 'SAME_PERSON' });
    expect(await decideVariant(f.db, BOSS, direksi, ID(9), 'APPROVED', '', 'old', NOW)).toEqual({ ok: false, error: 'STALE' });
    expect(await decideVariant(f.db, BOSS, marketing, ID(9), 'APPROVED', '', ver(row), NOW)).toEqual({ ok: false, error: 'NOT_ALLOWED' });
  });

  it('refuses approval when a cited claim was withdrawn since, and a rejection with no note; rejects with one', async () => {
    setup();
    const row = pending({ claims: [{ claim: claimRow({ status: 'WITHDRAWN' }) }] });
    const f = fakeDb([row]);
    expect(await decideVariant(f.db, BOSS, direksi, ID(9), 'APPROVED', '', ver(row), NOW)).toEqual({ ok: false, error: 'CLAIM_NOT_VALID' });
    expect(await decideVariant(f.db, BOSS, direksi, ID(9), 'REJECTED', '  ', '', NOW)).toEqual({ ok: false, error: 'NOTE_REQUIRED' });
    expect(await decideVariant(f.db, BOSS, direksi, ID(9), 'REJECTED', 'Klaim ditarik', '', NOW)).toEqual({ ok: true, done: 'REJECTED', id: ID(9) });
    expect(f.byId.get(ID(9))).toMatchObject({ status: 'REJECTED', rejectNote: 'Klaim ditarik' });
  });
});

describe('markLive', () => {
  const approved = (over: Row = {}) => variant({ status: 'APPROVED', decidedBy: BOSS.sub, ...over });
  const setup = () => vi.stubEnv('LEAD_FORM_LEGAL_ENTITY_ID', FORM_ENTITY);

  it('records LIVE with the day and the Meta id when the gate is open and every claim is cleared', async () => {
    setup();
    const f = fakeDb([approved()]);
    expect(await markLive(f.db, WRITER, marketing, ID(9), '2026-12-12', '123456789', NOW)).toEqual({ ok: true, done: 'LIVE', id: ID(9) });
    expect(f.byId.get(ID(9))).toMatchObject({ status: 'LIVE', liveOn: '2026-12-12', liveBy: WRITER.sub, metaAdId: '123456789' });
  });

  it('is refused with no gate row filled, with only one half, or with an expired opinion', async () => {
    setup();
    for (const gate of [null, { id: 1, legalReviewId: null, metaAccountRef: '1234567890', legalReview: null }, { id: 1, legalReviewId: ID(3), metaAccountRef: null, legalReview: { validUntil: null } }, { id: 1, legalReviewId: ID(3), metaAccountRef: '1234567890', legalReview: { validUntil: '2026-12-11' } }]) {
      const f = fakeDb([approved()], { gate });
      expect(await markLive(f.db, WRITER, marketing, ID(9), '2026-12-12', '', NOW)).toEqual({ ok: false, error: 'GATE_CLOSED' });
      expect(f.byId.get(ID(9))!.status).toBe('APPROVED');
    }
  });

  it('is refused when one cited claim is not cleared for ads, a claim ended before the day, or the day is to come', async () => {
    setup();
    for (const cleared of [[false], []]) expect(await markLive(fakeDb([approved()], { cleared }).db, WRITER, marketing, ID(9), '2026-12-12', '', NOW)).toEqual({ ok: false, error: 'NOT_CLEARED' });
    expect(await markLive(fakeDb([approved({ claims: [{ claim: claimRow({ validTo: '2026-12-10' }) }] })]).db, WRITER, marketing, ID(9), '2026-12-12', '', NOW)).toEqual({ ok: false, error: 'CLAIM_NOT_VALID' });
        expect(await markLive(fakeDb([approved()]).db, WRITER, marketing, ID(9), '2026-12-12', '12', NOW)).toEqual({ ok: false, error: 'BAD_META_ID' });
  });

  it('is refused for whoever recorded the opinion, and allowed for whoever entered the Meta account', async () => {
    setup();
    expect(await markLive(fakeDb([approved()]).db, { sub: ID(6), role: 'DIREKTUR' }, direksi, ID(9), '2026-12-12', '', NOW)).toEqual({ ok: false, error: 'GATE_PERSON' });
    expect(await markLive(fakeDb([approved()]).db, { sub: ID(4), role: 'DIREKTUR' }, direksi, ID(9), '2026-12-12', '', NOW)).toMatchObject({ ok: true, done: 'LIVE' });
  });

  it("asks the database about each cited claim with the owner's risk only when the current statement is accepted", async () => {
    setup();
    const asked = async (gate: Row) => {
      const f = fakeDb([approved()], { gate: { id: 1, legalReviewId: ID(3), legalConfirmedBy: null, metaConfirmedBy: ID(4), metaAccountRef: '1234567890', legalReview: { validUntil: null }, ...gate } });
      expect(await markLive(f.db, WRITER, marketing, ID(9), '2026-12-12', '', NOW)).toMatchObject({ ok: true });
      const call = (f.tx.$queryRaw.mock.calls as unknown as [readonly string[], ...unknown[]][]).find(([sql]) => sql.join('?').includes('claim_ad_cleared'))!;
      return call.slice(1);
    };
    expect(await asked({ riskAcceptedBy: ID(2), riskStatementVersion: '2026-12-30' })).toEqual(['2026-12-12', true, [ID(7)]]);
    expect(await asked({ riskAcceptedBy: ID(2), riskStatementVersion: '2026-12-08' })).toEqual(['2026-12-12', false, [ID(7)]]);
    expect(await asked({ riskAcceptedBy: null, riskStatementVersion: null })).toEqual(['2026-12-12', false, [ID(7)]]);
  });

  it('is refused for a day that is not today', async () => {
    setup();
    for (const day of ['2026-12-11', '2026-12-13']) expect(await markLive(fakeDb([approved()]).db, WRITER, marketing, ID(9), day, '', NOW)).toEqual({ ok: false, error: 'BAD_DAY' });
  });

  it('is refused from any state but APPROVED, for a role that does not write, and when the destination stopped working', async () => {
    setup();
    expect(await markLive(fakeDb([variant({ status: 'PENDING' })]).db, WRITER, marketing, ID(9), '2026-12-12', '', NOW)).toEqual({ ok: false, error: 'WRONG_STATE' });
    expect(await markLive(fakeDb([approved()]).db, WRITER, finance, ID(9), '2026-12-12', '', NOW)).toEqual({ ok: false, error: 'NOT_ALLOWED' });
    vi.stubEnv('LEAD_FORM_LEGAL_ENTITY_ID', '');
    expect(await markLive(fakeDb([approved()]).db, WRITER, marketing, ID(9), '2026-12-12', '', NOW)).toEqual({ ok: false, error: 'BAD_DESTINATION' });
  });
});

describe('markEnded', () => {
  it('ends an approved or a live variant, not before it went live, and nothing else', async () => {
    const live = variant({ status: 'LIVE', liveOn: '2026-12-12' });
    const f = fakeDb([live, variant({ id: ID(8), status: 'APPROVED' }), variant({ id: ID(6), status: 'PENDING' })]);
    expect(await markEnded(f.db, WRITER, marketing, ID(9), '2026-12-10', NOW)).toEqual({ ok: false, error: 'BAD_DAY' });
    expect(await markEnded(f.db, WRITER, marketing, ID(9), '2026-12-12', NOW)).toEqual({ ok: true, done: 'ENDED', id: ID(9) });
    expect(f.byId.get(ID(9))).toMatchObject({ status: 'ENDED', endedOn: '2026-12-12', endedBy: WRITER.sub });
    expect(await markEnded(f.db, WRITER, marketing, ID(8), '2026-12-12', NOW)).toMatchObject({ ok: true });
    expect(await markEnded(f.db, WRITER, marketing, ID(6), '2026-12-12', NOW)).toEqual({ ok: false, error: 'WRONG_STATE' });
  });
});

describe('saveGate', () => {
  it('is for a manager only, names the actor for the trigger that writes the history, and keeps the two halves with two people', async () => {
    const f = fakeDb([]);
    expect(await saveGate(f.db, WRITER, marketing, { kind: 'META_CLEARED' }, NOW)).toEqual({ ok: false, error: 'NOT_ALLOWED' });
    expect(await saveGate(f.db, BOSS, direksi, { kind: 'LEGAL_SET', reviewId: ID(3) }, NOW)).toMatchObject({ ok: true });
    expect(await saveGate(f.db, BOSS, direksi, { kind: 'META_SET', accountRef: '1234567890', verifiedOn: '2026-12-01' }, NOW)).toMatchObject({ ok: true });
    expect(await saveGate(f.db, BOSS, direksi, { kind: 'LEGAL_CLEARED' }, NOW)).toMatchObject({ ok: true });
    expect(f.tx.$queryRaw).toHaveBeenCalledTimes(6); // the actor and the row lock, for each of the three saves
    expect(f.tx.adGate.update).toHaveBeenCalledTimes(3);
    // The opinion's confirmer (ID(6)) cannot enter the account, nor the account's confirmer (ID(4)) the opinion.
    const g = fakeDb([]);
    expect(await saveGate(g.db, { sub: ID(6), role: 'DIREKTUR' }, direksi, { kind: 'META_SET', accountRef: '1234567890', verifiedOn: '2026-12-01' }, NOW)).toEqual({ ok: false, error: 'GATE_PERSON' });
    expect(await saveGate(g.db, { sub: ID(4), role: 'DIREKTUR' }, direksi, { kind: 'LEGAL_SET', reviewId: ID(3) }, NOW)).toEqual({ ok: false, error: 'GATE_PERSON' });
    expect(await saveGate(g.db, { sub: ID(6), role: 'DIREKTUR' }, direksi, { kind: 'LEGAL_SET', reviewId: ID(3) }, NOW)).toMatchObject({ ok: true });
  });

  it('refuses an unknown or expired review, a bad account id, and a verification day to come', async () => {
    const f = fakeDb([]);
    expect(await saveGate(f.db, BOSS, direksi, { kind: 'LEGAL_SET', reviewId: ID(6) }, NOW)).toEqual({ ok: false, error: 'NO_REVIEW' });
    expect(await saveGate(f.db, BOSS, direksi, { kind: 'LEGAL_SET', reviewId: 'x' }, NOW)).toEqual({ ok: false, error: 'NO_REVIEW' });
    expect(await saveGate(f.db, BOSS, direksi, { kind: 'LEGAL_SET', reviewId: ID(4) }, NOW)).toEqual({ ok: false, error: 'REVIEW_EXPIRED' });
    expect(await saveGate(f.db, BOSS, direksi, { kind: 'META_SET', accountRef: '12', verifiedOn: '2026-12-01' }, NOW)).toEqual({ ok: false, error: 'BAD_ACCOUNT' });
    expect(await saveGate(f.db, BOSS, direksi, { kind: 'META_SET', accountRef: '1234567890', verifiedOn: '2026-12-13' }, NOW)).toEqual({ ok: false, error: 'BAD_ACCOUNT' });
    expect(f.tx.adGate.update).not.toHaveBeenCalled();
  });
});

describe('saveGate: owner risk accepted', () => {
  const owner = { ...direksi, role: 'SUPER_ADMIN' };
  const ME = { sub: ID(2), role: 'SUPER_ADMIN' };
  it('is for SUPER_ADMIN only, needs the checkbox, and writes who, when and the pinned version', async () => {
    const f = fakeDb([]);
    expect(await saveGate(f.db, BOSS, direksi, { kind: 'RISK_ACCEPTED', agreed: true }, NOW)).toEqual({ ok: false, error: 'NOT_ALLOWED' });
    expect(await saveGate(f.db, BOSS, direksi, { kind: 'RISK_REVOKED' }, NOW)).toEqual({ ok: false, error: 'NOT_ALLOWED' });
    expect(await saveGate(f.db, WRITER, marketing, { kind: 'RISK_ACCEPTED', agreed: true }, NOW)).toEqual({ ok: false, error: 'NOT_ALLOWED' });
    expect(await saveGate(f.db, ME, owner, { kind: 'RISK_ACCEPTED', agreed: false }, NOW)).toEqual({ ok: false, error: 'RISK_AGREE' });
    expect(f.tx.adGate.update).not.toHaveBeenCalled();
    expect(await saveGate(f.db, ME, owner, { kind: 'RISK_ACCEPTED', agreed: true }, NOW)).toMatchObject({ ok: true });
    expect(f.tx.adGate.update).toHaveBeenLastCalledWith({ where: { id: 1 }, data: { riskAcceptedBy: ME.sub, riskAcceptedAt: NOW, riskStatementVersion: '2026-12-30' } });
    expect(await saveGate(f.db, ME, owner, { kind: 'RISK_REVOKED' }, NOW)).toMatchObject({ ok: true });
    expect(f.tx.adGate.update).toHaveBeenLastCalledWith({ where: { id: 1 }, data: { riskAcceptedBy: null, riskAcceptedAt: null, riskStatementVersion: null } });
  });

  it('opens the gate for markLive with the Meta account and no opinion, but not with an old version', async () => {
    vi.stubEnv('LEAD_FORM_LEGAL_ENTITY_ID', FORM_ENTITY);
    const base = { id: 1, legalReviewId: null, legalConfirmedBy: null, metaConfirmedBy: ID(4), metaAccountRef: '1234567890', legalReview: null, riskAcceptedBy: ID(2), riskStatementVersion: '2026-12-30' };
    const ok = fakeDb([variant({ status: 'APPROVED', decidedBy: BOSS.sub })], { gate: base });
    expect(await markLive(ok.db, WRITER, marketing, ID(9), '2026-12-12', '', NOW)).toMatchObject({ ok: true, done: 'LIVE' });
    const old = fakeDb([variant({ status: 'APPROVED', decidedBy: BOSS.sub })], { gate: { ...base, riskStatementVersion: '2026-11-01' } });
    expect(await markLive(old.db, WRITER, marketing, ID(9), '2026-12-12', '', NOW)).toEqual({ ok: false, error: 'GATE_CLOSED' });
  });
});

describe('saveGate: the risk acceptor and the Meta confirmer are two people, and a re-accept needs a revoke first', () => {
  const owner = { read: true, manage: true, stop: true, role: 'SUPER_ADMIN' };
  const gate = (over: Record<string, unknown> = {}) => ({ id: 1, legalReviewId: null, legalConfirmedBy: null, metaConfirmedBy: null, metaAccountRef: null, legalReview: null, riskAcceptedBy: null, riskStatementVersion: null, ...over });
  const meta = { kind: 'META_SET', accountRef: '1234567890', verifiedOn: '2026-12-01' } as const;
  it('refuses a second acceptance while one is current, but accepts over an old version', async () => {
    const open = fakeDb([], { gate: gate({ riskAcceptedBy: ID(5), riskStatementVersion: '2026-12-30' }) });
    expect(await saveGate(open.db, { sub: ID(2), role: 'SUPER_ADMIN' }, owner, { kind: 'RISK_ACCEPTED', agreed: true }, NOW)).toEqual({ ok: false, error: 'RISK_ALREADY' });
    expect(await saveGate(open.db, { sub: ID(5), role: 'SUPER_ADMIN' }, owner, { kind: 'RISK_ACCEPTED', agreed: true }, NOW)).toEqual({ ok: false, error: 'RISK_ALREADY' });
    expect(open.tx.adGate.update).not.toHaveBeenCalled();
    const old = fakeDb([], { gate: gate({ riskAcceptedBy: ID(5), riskStatementVersion: '2026-11-01' }) });
    expect(await saveGate(old.db, { sub: ID(2), role: 'SUPER_ADMIN' }, owner, { kind: 'RISK_ACCEPTED', agreed: true }, NOW)).toMatchObject({ ok: true });
  });
  it('keeps the risk acceptor and whoever entered the Meta account apart, both ways', async () => {
    const accepted = fakeDb([], { gate: gate({ riskAcceptedBy: ID(5), riskStatementVersion: '2026-12-30' }) });
    expect(await saveGate(accepted.db, { sub: ID(5), role: 'SUPER_ADMIN' }, owner, meta, NOW)).toEqual({ ok: false, error: 'GATE_PERSON' });
    expect(await saveGate(accepted.db, { sub: ID(6), role: 'DIREKTUR' }, direksi, meta, NOW)).toMatchObject({ ok: true });
    const hasMeta = fakeDb([], { gate: gate({ metaConfirmedBy: ID(5), metaAccountRef: '1234567890' }) });
    expect(await saveGate(hasMeta.db, { sub: ID(5), role: 'SUPER_ADMIN' }, owner, { kind: 'RISK_ACCEPTED', agreed: true }, NOW)).toEqual({ ok: false, error: 'GATE_PERSON' });
    expect(await saveGate(hasMeta.db, { sub: ID(2), role: 'SUPER_ADMIN' }, owner, { kind: 'RISK_ACCEPTED', agreed: true }, NOW)).toMatchObject({ ok: true });
    // An acceptance of an old version no longer holds anyone apart.
    const old = fakeDb([], { gate: gate({ riskAcceptedBy: ID(5), riskStatementVersion: '2026-11-01' }) });
    expect(await saveGate(old.db, { sub: ID(5), role: 'SUPER_ADMIN' }, owner, meta, NOW)).toMatchObject({ ok: true });
  });
});

describe('markLive: the owner who accepted the risk', () => {
  it('does not mark an ad live (GATE_PERSON), a different user does', async () => {
    vi.stubEnv('LEAD_FORM_LEGAL_ENTITY_ID', FORM_ENTITY);
    const gate = { id: 1, legalReviewId: null, legalConfirmedBy: null, metaConfirmedBy: ID(4), metaAccountRef: '1234567890', legalReview: null, riskAcceptedBy: ID(2), riskStatementVersion: '2026-12-30' };
    const row = () => variant({ status: 'APPROVED', decidedBy: ID(3) });
    expect(await markLive(fakeDb([row()], { gate }).db, { sub: ID(2), role: 'SUPER_ADMIN' }, marketing, ID(9), '2026-12-12', '', NOW)).toEqual({ ok: false, error: 'GATE_PERSON' });
    expect(await markLive(fakeDb([row()], { gate }).db, { sub: ID(1), role: 'MARKETING' }, marketing, ID(9), '2026-12-12', '', NOW)).toMatchObject({ ok: true });
  });
});

describe('labels', () => {
  it('pass the repository wording rules, so the screens carry no forbidden word or long dash', () => {
    for (const text of [...Object.values(AD_ERROR), ...Object.values(AD_DONE)]) expect(scan('labels.txt', text)).toEqual([]);
  });
});
