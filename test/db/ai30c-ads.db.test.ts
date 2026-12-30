import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';

import type { PrismaClient } from '@/generated/prisma/client';
import { adVersion, RISK_STATEMENT_VERSION } from '@/lib/ads/rules';
import { createVariant, decideVariant, markEnded, markLive, saveGate, submitVariant } from '@/lib/ads/service';
import { newRefCode } from '@/lib/attribution/rules';
import { addDays, wibDate } from '@/lib/read/format';
import { describeDb, type FreshDatabase, freshDatabase } from './fresh-db';

// AI-30c (D1) on real Postgres, as the app's role: the variant shape and limits, the state machine, "an ad cites only approved claims
// valid from its first to its last day", the second-person rule, and above all the trigger that refuses LIVE unless the ad gate is open
// (legal opinion recorded and not expired or the owner's risk accepted, Meta account entered, EVERY cited claim cleared for ads). Every APPROVED/PENDING row is reached
// through the real path (a DRAFT, then updates), because the insert guards refuse any other way in. Days are relative to today's WIB
// day, because the go-live trigger reads the database clock. CI is the proof.
const WRITER = randomUUID();
const EDITOR = randomUUID();
const BOSS = randomUUID();
const marketing = { read: true, manage: false, stop: false, role: 'MARKETING' };
const direksi = { read: true, manage: true, stop: true, role: 'DIREKTUR' };
const TODAY = wibDate(Date.now());
const START = addDays(TODAY, -1);
const END = addDays(TODAY, 30);
const FORM_ENTITY = '3f1e2d4c-8b7a-4f60-9e21-5c4b3a291807';

describeDb('AI-30c: ad variants and the ad gate on real Postgres', () => {
  let db: FreshDatabase;
  let app: PrismaClient;
  let campaignId: string;
  let n = 0;
  beforeAll(async () => {
    db = await freshDatabase();
    app = db.app;
  }, 180_000);
  afterAll(async () => db?.drop());
  afterEach(() => vi.unstubAllEnvs());
  beforeEach(async () => {
    await db.superuser.$transaction(async (tx) => {
      await tx.$executeRawUnsafe('SET LOCAL session_replication_role = replica');
      for (const table of ['ad_variant_claims', 'ad_variants', 'ad_campaigns', 'ad_gate_events', 'legal_review_items', 'legal_reviews', 'claims', 'agent_work_logs']) await tx.$executeRawUnsafe(`DELETE FROM ${table}`);
      await tx.$executeRawUnsafe('UPDATE ad_gate SET legal_review_id = NULL, legal_confirmed_by = NULL, legal_confirmed_at = NULL, meta_account_ref = NULL, meta_verified_on = NULL, meta_confirmed_by = NULL, meta_confirmed_at = NULL, risk_accepted_by = NULL, risk_accepted_at = NULL, risk_statement_version = NULL');
    });
    campaignId = (await app.adCampaign.create({ data: { code: `camp-${randomUUID().slice(0, 8)}`, name: 'Kampanye', objective: 'FORMULIR', createdBy: WRITER } })).id;
  });

  const claimData = (over: Record<string, unknown> = {}) => ({
    id: randomUUID(),
    text: 'Depot buka setiap hari pukul 07.00.',
    category: 'PRODUK' as const,
    sourceKind: 'DOKUMEN' as const,
    sourceRef: 'SOP depot versi 2026-11',
    validFrom: '2026-01-01',
    createdBy: WRITER,
    ...over,
  });
  /** A DRAFT claim, then APPROVED by a second person: the only way in. */
  const approved = async (over: Record<string, unknown> = {}) => {
    const c = await app.claim.create({ data: claimData(over) });
    return app.claim.update({ where: { id: c.id }, data: { status: 'APPROVED', approvedBy: BOSS, approvedAt: new Date() } });
  };
  const review = (over: Record<string, unknown> = {}) =>
    app.legalReview.create({ data: { reviewerName: 'Dr. Contoh', docRef: `Opini ${++n}`, reviewedOn: '2026-11-01', scopeNote: 'Iklan dan klaim', recordedBy: BOSS, ...over } });
  const clear = async (claimId: string, outcome: 'CLEARED' | 'CLEARED_WITH_CHANGES' | 'NOT_CLEARED' = 'CLEARED', reviewOver: Record<string, unknown> = {}) =>
    app.legalReviewItem.create({ data: { reviewId: (await review(reviewOver)).id, claimId, outcome } });
  const openGate = async (reviewOver: Record<string, unknown> = {}) => {
    const r = await review(reviewOver);
    await app.adGate.update({ where: { id: 1 }, data: { legalReviewId: r.id, legalConfirmedBy: BOSS, legalConfirmedAt: new Date(), metaAccountRef: '1234567890', metaVerifiedOn: '2026-11-15', metaConfirmedBy: EDITOR, metaConfirmedAt: new Date() } });
    return r;
  };
  /** A DRAFT variant (an agent draft: no person author) that cites the claims while it is a draft. */
  const variant = async (claimIds: string[], over: Record<string, unknown> = {}) => {
    const id = randomUUID();
    await app.adVariant.create({
      data: {
        id,
        campaignId,
        code: `a-${newRefCode()}`,
        headline: `Judul ${++n}`,
        primaryText: 'Depot buka setiap hari pukul 07.00.',
        cta: 'DAFTAR',
        destination: 'FORMULIR',
        planStart: START,
        planEnd: END,
        author: 'AGENT_TEMPLATE',
        ...over,
        claims: { create: claimIds.map((claimId) => ({ claimId })) },
      } as never,
    });
    return id;
  };
  const setStatus = (id: string, data: Record<string, unknown>) => app.adVariant.update({ where: { id }, data: data as never });
  const submit = (id: string, by = EDITOR) => setStatus(id, { status: 'PENDING', submittedAt: new Date(), submittedBy: by });
  const approve = (id: string, by = BOSS) => setStatus(id, { status: 'APPROVED', decidedBy: by, decidedAt: new Date() });
  const live = (id: string, day = TODAY) => setStatus(id, { status: 'LIVE', liveOn: day, liveBy: WRITER });
  /** An approved ad whose single claim is CLEARED, with the gate open. */
  const ready = async () => {
    const c = await approved();
    await clear(c.id);
    await openGate();
    const id = await variant([c.id]);
    await submit(id);
    await approve(id);
    return { id, claim: c };
  };

  it('seeds an empty gate and the Iklan cap (the agent is built by the D2 migration), and allows no second gate row', async () => {
    expect(await app.adGate.findUnique({ where: { id: 1 } })).toMatchObject({ legalReviewId: null, metaAccountRef: null });
    expect((await app.agent.findUnique({ where: { id: 'iklan' } }))?.build).toBe('BUILT');
    expect((await app.agentSpendCap.findUnique({ where: { agentId: 'iklan' } }))?.monthlyCapMicroIdr).toBe(250_000_000_000n);
    await expect(app.adGate.create({ data: { id: 2 } })).rejects.toThrow();
  });

  it('lets an agent variant wait with no submitter, and still needs a person to approve it', async () => {
    const c = await approved();
    const id = await variant([c.id]);
    await setStatus(id, { status: 'PENDING', submittedAt: new Date() });
    expect(await app.adVariant.findUniqueOrThrow({ where: { id } })).toMatchObject({ status: 'PENDING', submittedBy: null });
    await expect(setStatus(id, { status: 'APPROVED', decidedAt: new Date() })).rejects.toThrow();
    await approve(id);
  });

  it("refuses no submitter on a person's variant and on an agent variant a person edited", async () => {
    const c = await approved();
    const own = await variant([c.id], { author: 'PERSON', createdBy: WRITER, lastEditedBy: WRITER });
    await expect(setStatus(own, { status: 'PENDING', submittedAt: new Date() })).rejects.toThrow();
    const edited = await variant([c.id], { lastEditedBy: EDITOR });
    await expect(setStatus(edited, { status: 'PENDING', submittedAt: new Date() })).rejects.toThrow();
  });

  it('refuses a variant inserted in any state but DRAFT', async () => {
    const base = { campaignId, code: `a-${newRefCode()}`, headline: 'a', primaryText: 'b', cta: 'DAFTAR', destination: 'FORMULIR', planStart: START, planEnd: END, author: 'AGENT_TEMPLATE' } as const;
    await expect(db.superuser.adVariant.create({ data: { ...base, status: 'PENDING', submittedAt: new Date(), submittedBy: EDITOR } })).rejects.toThrow(/always a draft/);
    await expect(db.superuser.adVariant.create({ data: { ...base, code: `a-${newRefCode()}`, status: 'LIVE', decidedBy: BOSS, decidedAt: new Date(), liveOn: TODAY, liveBy: BOSS } })).rejects.toThrow(/always a draft/);
    expect(await app.adVariant.count()).toBe(0);
  });

  it("holds Meta's limits and the shape: 40, 500, 30, the code, the days, the form id, VIDEO needs its item", async () => {
    await variant([], { headline: 'a'.repeat(40), primaryText: 'b'.repeat(500), description: 'c'.repeat(30) });
    await expect(variant([], { headline: 'a'.repeat(41) })).rejects.toThrow();
    await expect(variant([], { headline: '' })).rejects.toThrow();
    await expect(variant([], { primaryText: 'b'.repeat(501) })).rejects.toThrow();
    await expect(variant([], { primaryText: '' })).rejects.toThrow();
    await expect(variant([], { description: 'c'.repeat(31) })).rejects.toThrow();
    await expect(variant([], { visualBrief: 'v'.repeat(301) })).rejects.toThrow();
    await expect(variant([], { code: 'a-ABCDEF' })).rejects.toThrow();
    await expect(variant([], { code: 'a-00000o' })).rejects.toThrow();
    await expect(variant([], { code: 'ref-k7m2xq' })).rejects.toThrow();
    await expect(variant([], { planEnd: addDays(START, -1) })).rejects.toThrow();
    await expect(variant([], { planStart: '2026-13-45' })).rejects.toThrow();
    await expect(variant([], { destination: 'FORMULIR_META', metaFormId: 'abc' })).rejects.toThrow();
    await expect(variant([], { destination: 'FORMULIR', metaFormId: '12345' })).rejects.toThrow();
    await variant([], { destination: 'FORMULIR_META', metaFormId: '12345' });
    await expect(variant([], { format: 'VIDEO' })).rejects.toThrow(); // a video ad names its video item
    await expect(variant([], { author: 'PERSON' })).rejects.toThrow(); // a person author has a person
    await expect(variant([], { author: 'AGENT_LLM' })).rejects.toThrow(); // an LLM draft names its model
  });

  it('refuses the same words twice in a campaign, a 21st variant, and a 4th claim', async () => {
    await variant([], { headline: 'Sama', primaryText: 'Teks sama' });
    await expect(variant([], { headline: 'Sama', primaryText: 'Teks sama' })).rejects.toThrow();
    const other = (await app.adCampaign.create({ data: { code: `camp-${randomUUID().slice(0, 8)}`, name: 'Lain', objective: 'FORMULIR', createdBy: WRITER } })).id;
    await variant([], { campaignId: other, headline: 'Sama', primaryText: 'Teks sama' }); // another campaign is fine
    for (let i = 0; i < 19; i++) await variant([]);
    await expect(variant([])).rejects.toThrow(/at most 20/);
    const claims = [await approved(), await approved(), await approved(), await approved()];
    await expect(variant(claims.map((c) => c.id), { campaignId: other })).rejects.toThrow(/at most 3/);
  });

  it('moves only along the state machine, and never skips the approval', async () => {
    const c = await approved();
    const id = await variant([c.id]);
    for (const status of ['APPROVED', 'LIVE', 'ENDED', 'REJECTED']) await expect(setStatus(id, { status, decidedBy: BOSS, decidedAt: new Date(), liveOn: TODAY, liveBy: BOSS, endedOn: TODAY, endedBy: BOSS, rejectNote: 'x' }), status).rejects.toThrow();
    await submit(id);
    await expect(setStatus(id, { status: 'LIVE', decidedBy: BOSS, decidedAt: new Date(), liveOn: TODAY, liveBy: BOSS })).rejects.toThrow();
    await approve(id);
    await expect(setStatus(id, { status: 'PENDING', submittedAt: new Date(), submittedBy: EDITOR })).rejects.toThrow(); // no way back
    await expect(setStatus(id, { status: 'DRAFT' })).rejects.toThrow();
  });

  it('enters PENDING only with a cited claim that is approved and valid from the first to the last day', async () => {
    const good = await approved();
    await expect(submit(await variant([]))).rejects.toThrow(/at least one approved claim/);
    const draftClaim = await app.claim.create({ data: claimData() });
    await expect(submit(await variant([draftClaim.id]))).rejects.toThrow(/not approved and valid/);
    const ends = await approved({ validTo: addDays(END, -1) });
    await expect(submit(await variant([ends.id]))).rejects.toThrow(/not approved and valid/); // ends before the last planned day
    const starts = await approved({ validFrom: TODAY });
    await expect(submit(await variant([starts.id]))).rejects.toThrow(/not approved and valid/); // starts after the first planned day
    const exact = await approved({ validTo: END });
    await submit(await variant([exact.id]));
    await submit(await variant([good.id]));
  });

  it('keeps the words and the claims of a submitted variant, and lets a rejected one be edited again', async () => {
    const c = await approved();
    const id = await variant([c.id]);
    await submit(id);
    for (const data of [{ headline: 'Lain' }, { primaryText: 'Lain' }, { description: 'x' }, { cta: 'HUBUNGI_KAMI' }, { destination: 'WHATSAPP' }, { visualBrief: 'x' }, { planEnd: addDays(END, 1) }, { format: 'KARUSEL' }]) {
      await expect(setStatus(id, data), JSON.stringify(data)).rejects.toThrow(/keeps its words/);
    }
    await expect(app.adVariantClaim.create({ data: { variantId: id, claimId: (await approved()).id } })).rejects.toThrow(/cannot change/);
    await expect(app.adVariantClaim.delete({ where: { variantId_claimId: { variantId: id, claimId: c.id } } })).rejects.toThrow(/cannot change/);
    await setStatus(id, { status: 'REJECTED', decidedBy: BOSS, decidedAt: new Date(), rejectNote: 'Ubah' });
    await setStatus(id, { headline: 'Diubah' });
    await app.adVariantClaim.create({ data: { variantId: id, claimId: (await approved()).id } });
  });

  it('refuses an approver who wrote, submitted or last edited the variant, and a rejection with no note', async () => {
    const c = await approved();
    const id = await variant([c.id], { author: 'PERSON', createdBy: WRITER, lastEditedBy: EDITOR });
    await submit(id, WRITER);
    await expect(approve(id, WRITER)).rejects.toThrow();
    await expect(approve(id, EDITOR)).rejects.toThrow();
    await expect(setStatus(id, { status: 'REJECTED', decidedBy: BOSS, decidedAt: new Date() })).rejects.toThrow();
    await approve(id, BOSS);
  });

  it('turns an approved variant to REJECTED only when a cited claim is no longer approved', async () => {
    const c = await approved();
    const id = await variant([c.id]);
    await submit(id);
    await approve(id);
    await expect(setStatus(id, { status: 'REJECTED', rejectNote: 'x' })).rejects.toThrow();
    await app.claim.update({ where: { id: c.id }, data: { status: 'WITHDRAWN', withdrawnBy: BOSS, withdrawnAt: new Date(), withdrawReason: 'Berubah' } });
    await setStatus(id, { status: 'REJECTED', rejectNote: 'Klaim ditarik' });
  });

  it('refuses LIVE with an empty gate, a gate with only the opinion, and a gate with only the account', async () => {
    const c = await approved();
    await clear(c.id);
    const id = await variant([c.id]);
    await submit(id);
    await approve(id);
    await expect(live(id)).rejects.toThrow(/not both entered/);
    const r = await review();
    await app.adGate.update({ where: { id: 1 }, data: { legalReviewId: r.id, legalConfirmedBy: BOSS, legalConfirmedAt: new Date() } });
    await expect(live(id)).rejects.toThrow(/not both entered/);
    await app.adGate.update({ where: { id: 1 }, data: { legalReviewId: null, legalConfirmedBy: null, legalConfirmedAt: null, metaAccountRef: '1234567890', metaVerifiedOn: '2026-11-15', metaConfirmedBy: BOSS, metaConfirmedAt: new Date() } });
    await expect(live(id)).rejects.toThrow(/not both entered/);
    expect((await app.adVariant.findUniqueOrThrow({ where: { id } })).status).toBe('APPROVED');
  });

  it('owner risk accepted: LIVE refused with neither, allowed with risk + Meta, refused with another version or after revoke, ads already LIVE stay LIVE', async () => {
    const c = await approved();
    await clear(c.id);
    const mk = async () => {
      const id = await variant([c.id]);
      await submit(id);
      await approve(id);
      return id;
    };
    const metaOnly = { metaAccountRef: '1234567890', metaVerifiedOn: '2026-11-15', metaConfirmedBy: EDITOR, metaConfirmedAt: new Date() };
    const risk = (version: string) => ({ riskAcceptedBy: BOSS, riskAcceptedAt: new Date(), riskStatementVersion: version });
    const a = await mk();
    await expect(live(a)).rejects.toThrow(/not both entered/);
    await app.adGate.update({ where: { id: 1 }, data: risk(RISK_STATEMENT_VERSION) });
    await expect(live(a)).rejects.toThrow(/not both entered/); // risk without the Meta account
    await app.adGate.update({ where: { id: 1 }, data: { ...metaOnly, ...risk('2026-11-01') } });
    await expect(live(a)).rejects.toThrow(/older statement/);
    await app.adGate.update({ where: { id: 1 }, data: risk(RISK_STATEMENT_VERSION) });
    await live(a);
    expect((await app.adVariant.findUniqueOrThrow({ where: { id: a } })).status).toBe('LIVE');
    // Revoke: a new ad is refused, the ad that is already LIVE stays LIVE.
    const b = await mk();
    await app.adGate.update({ where: { id: 1 }, data: { riskAcceptedBy: null, riskAcceptedAt: null, riskStatementVersion: null } });
    await expect(live(b)).rejects.toThrow(/not both entered/);
    expect((await app.adVariant.findUniqueOrThrow({ where: { id: a } })).status).toBe('LIVE');
  });

  it('owner risk accepted: the owner who accepted it cannot mark an ad live, someone else can', async () => {
    const c = await approved();
    await clear(c.id);
    const id = await variant([c.id]);
    await submit(id);
    await approve(id);
    await app.adGate.update({ where: { id: 1 }, data: { metaAccountRef: '1234567890', metaVerifiedOn: '2026-11-15', metaConfirmedBy: EDITOR, metaConfirmedAt: new Date(), riskAcceptedBy: BOSS, riskAcceptedAt: new Date(), riskStatementVersion: RISK_STATEMENT_VERSION } });
    await expect(setStatus(id, { status: 'LIVE', liveOn: TODAY, liveBy: BOSS })).rejects.toThrow(/whoever confirmed the legal half/);
    // Two people are enough: whoever entered the Meta account marks it.
    await setStatus(id, { status: 'LIVE', liveOn: TODAY, liveBy: EDITOR });
    expect((await app.adVariant.findUniqueOrThrow({ where: { id } })).status).toBe('LIVE');
  });

  it("owner risk accepted: it covers a cited claim with no review, never a KEUANGAN claim, an HQ assumption, or a claim a lawyer did not clear", async () => {
    const OLD = '2026-12-08';
    const gate = (version: string | null) =>
      app.adGate.update({ where: { id: 1 }, data: { metaAccountRef: '1234567890', metaVerifiedOn: '2026-11-15', metaConfirmedBy: EDITOR, metaConfirmedAt: new Date(), riskAcceptedBy: version && BOSS, riskAcceptedAt: version && new Date(), riskStatementVersion: version } });
    const ad = async (claimIds: string[]) => {
      const id = await variant(claimIds);
      await submit(id);
      await approve(id);
      return id;
    };
    const partner = await approved({ category: 'KEMITRAAN', text: 'Biaya Paket Owner untuk satu depot.' });
    const fact = await approved({ category: 'LAINNYA', text: 'Depot tersebar di Bekasi.' });
    // Accepted under the older words: the gate stays shut.
    await gate(OLD);
    await expect(live(await ad([partner.id]))).rejects.toThrow(/older statement/);
    // An opinion in the gate without the risk does not clear an unreviewed claim.
    const r = await review();
    await app.adGate.update({ where: { id: 1 }, data: { legalReviewId: r.id, legalConfirmedBy: BOSS, legalConfirmedAt: new Date(), riskAcceptedBy: null, riskAcceptedAt: null, riskStatementVersion: null } });
    await expect(live(await ad([partner.id]))).rejects.toThrow(/no legal clearance/);
    await app.adGate.update({ where: { id: 1 }, data: { legalReviewId: null, legalConfirmedBy: null, legalConfirmedAt: null } });

    await gate(RISK_STATEMENT_VERSION);
    const id = await ad([partner.id, fact.id]);
    // The whole path as the app takes it: the person who entered the Meta account marks it live.
    vi.stubEnv('LEAD_FORM_LEGAL_ENTITY_ID', FORM_ENTITY);
    expect(await markLive(app, { sub: BOSS, role: 'SUPER_ADMIN' }, direksi, id, TODAY, '')).toEqual({ ok: false, error: 'GATE_PERSON' });
    expect(await markLive(app, { sub: EDITOR, role: 'DIREKTUR' }, direksi, id, TODAY, '')).toMatchObject({ ok: true, done: 'LIVE' });

    const prospectus = await app.prospectusVersion.create({ data: { label: `P-${++n}`, sha256: 'a'.repeat(64), issuedOn: '2026-11-01', createdBy: BOSS } });
    const refused = [
      await approved({ category: 'KEUANGAN', sourceKind: 'PROSPEKTUS', text: 'Biaya bulanan depot menurut prospektus.', prospectusVersionId: prospectus.id }),
      await approved({ category: 'KEMITRAAN', sourceKind: 'ASUMSI_HQ', text: 'Asumsi HQ: pelatihan awal untuk mitra.' }),
    ];
    for (const outcome of ['CLEARED_WITH_CHANGES', 'NOT_CLEARED'] as const) {
      const c = await approved({ category: 'KEMITRAAN', text: `Klaim yang ditinjau ${outcome}.` });
      await clear(c.id, outcome);
      refused.push(c);
    }
    for (const c of refused) {
      const other = await ad([fact.id, c.id]);
      await expect(live(other)).rejects.toThrow(/no legal clearance/);
      expect(await markLive(app, { sub: EDITOR, role: 'DIREKTUR' }, direksi, other, TODAY, '')).toEqual({ ok: false, error: 'NOT_CLEARED' });
    }
  });

  it('owner risk accepted: a re-accept needs a revoke, a change of acceptor leaves a row, the two halves stay two people, live_by is required', async () => {
    const owner = { read: true, manage: true, stop: true, role: 'SUPER_ADMIN' };
    const as = (sub: string) => ({ sub, role: 'SUPER_ADMIN' });
    const OWNER2 = randomUUID();
    expect(await saveGate(app, as(BOSS), owner, { kind: 'RISK_ACCEPTED', agreed: true })).toMatchObject({ ok: true });
    expect(await saveGate(app, as(OWNER2), owner, { kind: 'RISK_ACCEPTED', agreed: true })).toEqual({ ok: false, error: 'RISK_ALREADY' });
    expect((await app.adGate.findUniqueOrThrow({ where: { id: 1 } })).riskAcceptedBy).toBe(BOSS);
    // The acceptor does not enter the Meta account; someone else does, and then does not accept the risk either.
    expect(await saveGate(app, as(BOSS), owner, { kind: 'META_SET', accountRef: '1234567890', verifiedOn: TODAY })).toEqual({ ok: false, error: 'GATE_PERSON' });
    expect(await saveGate(app, as(EDITOR), owner, { kind: 'META_SET', accountRef: '1234567890', verifiedOn: TODAY })).toMatchObject({ ok: true });
    expect(await saveGate(app, as(BOSS), owner, { kind: 'RISK_REVOKED' })).toMatchObject({ ok: true });
    expect(await saveGate(app, as(EDITOR), owner, { kind: 'RISK_ACCEPTED', agreed: true })).toEqual({ ok: false, error: 'GATE_PERSON' });
    // A direct change of acceptor at the same version still writes a RISK_ACCEPTED row.
    await app.adGate.update({ where: { id: 1 }, data: { riskAcceptedBy: BOSS, riskAcceptedAt: new Date(), riskStatementVersion: RISK_STATEMENT_VERSION } });
    await app.adGate.update({ where: { id: 1 }, data: { riskAcceptedBy: OWNER2 } });
    const kinds = (await app.adGateEvent.findMany({ where: { kind: { startsWith: 'RISK' } }, orderBy: { at: 'asc' } })).map((e) => [e.kind, e.by]);
    expect(kinds.slice(-2)).toEqual([['RISK_ACCEPTED', BOSS], ['RISK_ACCEPTED', OWNER2]]);
    // The trigger: the risk acceptor who also entered the Meta account is refused, unless an unexpired opinion also holds.
    const c = await approved();
    await clear(c.id);
    const id = await variant([c.id]);
    await submit(id);
    await approve(id);
    await app.adGate.update({ where: { id: 1 }, data: { riskAcceptedBy: EDITOR } });
    await expect(live(id)).rejects.toThrow(/also entered the Meta account/);
    const r = await review();
    await app.adGate.update({ where: { id: 1 }, data: { legalReviewId: r.id, legalConfirmedBy: BOSS, legalConfirmedAt: new Date() } });
    // live_by NULL is refused by the trigger itself (a NULL would slip past the person check).
    await expect(setStatus(id, { status: 'LIVE', liveOn: TODAY, liveBy: null })).rejects.toThrow(/live by a person/);
    await live(id);
    expect((await app.adVariant.findUniqueOrThrow({ where: { id } })).status).toBe('LIVE');
  });

  it('owner risk accepted: the shape is all or nothing and the history names the version', async () => {
    const set = (data: Record<string, unknown>) => app.adGate.update({ where: { id: 1 }, data });
    await expect(set({ riskAcceptedBy: BOSS })).rejects.toThrow();
    await expect(set({ riskAcceptedBy: BOSS, riskAcceptedAt: new Date() })).rejects.toThrow();
    await expect(set({ riskStatementVersion: RISK_STATEMENT_VERSION })).rejects.toThrow();
    await expect(set({ riskAcceptedBy: BOSS, riskAcceptedAt: new Date(), riskStatementVersion: 'versi-1' })).rejects.toThrow();
    await set({ riskAcceptedBy: BOSS, riskAcceptedAt: new Date(), riskStatementVersion: RISK_STATEMENT_VERSION });
    await set({ riskAcceptedBy: null, riskAcceptedAt: null, riskStatementVersion: null });
    const events = await app.adGateEvent.findMany({ orderBy: { at: 'asc' } });
    expect(events.map((e) => [e.kind, e.detail])).toEqual([['RISK_ACCEPTED', RISK_STATEMENT_VERSION], ['RISK_REVOKED', RISK_STATEMENT_VERSION]]);
    expect(events[0]!.by).toBe(BOSS);
    await expect(db.superuser.adGateEvent.create({ data: { kind: 'RISK_OTHER', by: BOSS } })).rejects.toThrow();
  });

  it('refuses LIVE when the opinion in the gate has expired since it was entered', async () => {
    const { id } = await ready();
    // The gate itself refuses an expired opinion; time passing is simulated by writing the old one straight in, triggers off.
    const old = await review({ reviewedOn: '2026-01-01', validUntil: '2026-01-02' });
    await db.superuser.$transaction(async (tx) => {
      await tx.$executeRawUnsafe('SET LOCAL session_replication_role = replica');
      await tx.$executeRawUnsafe(`UPDATE ad_gate SET legal_review_id = '${old.id}'`);
    });
    await expect(live(id)).rejects.toThrow(/legal opinion in the gate has expired/);
  });

  it('refuses an expired opinion entered into the gate, and a half-filled gate', async () => {
    const old = await review({ reviewedOn: '2026-01-01', validUntil: '2026-01-02' });
    await expect(app.adGate.update({ where: { id: 1 }, data: { legalReviewId: old.id, legalConfirmedBy: BOSS, legalConfirmedAt: new Date() } })).rejects.toThrow(/expired/);
    await expect(app.adGate.update({ where: { id: 1 }, data: { legalReviewId: (await review()).id } })).rejects.toThrow(); // no one confirmed it
    await expect(app.adGate.update({ where: { id: 1 }, data: { metaAccountRef: '1234567890' } })).rejects.toThrow(); // no verification day
    await expect(app.adGate.update({ where: { id: 1 }, data: { metaAccountRef: 'abc', metaVerifiedOn: '2026-11-15', metaConfirmedBy: BOSS, metaConfirmedAt: new Date() } })).rejects.toThrow();
    await expect(app.adGate.update({ where: { id: 1 }, data: { legalReviewId: randomUUID(), legalConfirmedBy: BOSS, legalConfirmedAt: new Date() } })).rejects.toThrow(); // not a recorded review
  });

  it('refuses LIVE when any cited claim is not CLEARED (none, changes, not cleared, expired), and passes when every one is', async () => {
    await openGate();
    const cleared = await approved();
    await clear(cleared.id);
    for (const outcome of [null, 'CLEARED_WITH_CHANGES', 'NOT_CLEARED'] as const) {
      const bad = await approved({ text: 'Depot melayani antar galon.' });
      if (outcome) await clear(bad.id, outcome);
      const id = await variant([cleared.id, bad.id]);
      await submit(id);
      await approve(id);
      await expect(live(id), String(outcome)).rejects.toThrow(/no legal clearance/);
    }
    const expired = await approved({ text: 'Depot menerima pembayaran tunai.' });
    await clear(expired.id, 'CLEARED', { reviewedOn: '2026-01-01', validUntil: '2026-01-02' });
    const idExpired = await variant([cleared.id, expired.id]);
    await submit(idExpired);
    await approve(idExpired);
    await expect(live(idExpired)).rejects.toThrow(/no legal clearance/);
    const good = await variant([cleared.id]);
    await submit(good);
    await approve(good);
    await live(good);
    expect(await app.adVariant.findUniqueOrThrow({ where: { id: good } })).toMatchObject({ status: 'LIVE', liveOn: TODAY });
  });

  it('refuses LIVE for a day to come, and for a Meta form ad with no form id; a later legal change reads the newest opinion', async () => {
    const { id, claim } = await ready();
    await expect(live(id, addDays(TODAY, 1))).rejects.toThrow(/day it goes live/);
    await expect(live(id, addDays(TODAY, -1))).rejects.toThrow(/day it goes live/);
    await clear(claim.id, 'NOT_CLEARED', { reviewedOn: '2026-11-20' }); // a newer opinion withdraws the clearance
    await expect(live(id)).rejects.toThrow(/no legal clearance/);
    await clear(claim.id, 'CLEARED', { reviewedOn: '2026-11-25' });
    await live(id);
    const c2 = await approved();
    await clear(c2.id);
    const meta = await variant([c2.id], { destination: 'FORMULIR_META' }); // the shape allows it while a draft; LIVE needs the id
    await submit(meta);
    await approve(meta);
    await expect(live(meta)).rejects.toThrow(/form id/);
  });

  it('ends a live ad, and an ended ad is final; an approved ad can be cancelled before it ran', async () => {
    const { id } = await ready();
    await live(id);
    await expect(setStatus(id, { status: 'APPROVED' })).rejects.toThrow();
    await setStatus(id, { status: 'ENDED', endedOn: TODAY, endedBy: WRITER });
    await expect(setStatus(id, { status: 'LIVE', liveOn: TODAY, liveBy: WRITER })).rejects.toThrow();
    const c = await approved();
    const cancelled = await variant([c.id]);
    await submit(cancelled);
    await approve(cancelled);
    await setStatus(cancelled, { status: 'ENDED', endedOn: TODAY, endedBy: WRITER });
  });

  it('holds the two halves of the gate with two people; whoever recorded the opinion does not mark an ad live, whoever entered the Meta account may', async () => {
    const { id } = await ready(); // legal by BOSS, Meta by EDITOR
    await expect(app.adGate.update({ where: { id: 1 }, data: { metaConfirmedBy: BOSS } })).rejects.toThrow(/ad_gate_two_people/);
    await expect(live(id).catch(() => null)).resolves.not.toBeNull(); // WRITER is neither
    const c = await approved();
    await clear(c.id);
    const other = await variant([c.id]);
    await submit(other);
    await approve(other);
    await expect(setStatus(other, { status: 'LIVE', liveOn: TODAY, liveBy: BOSS })).rejects.toThrow(/does not also mark an ad live/);
    await setStatus(other, { status: 'LIVE', liveOn: TODAY, liveBy: EDITOR });
    expect((await app.adVariant.findUniqueOrThrow({ where: { id: other } })).liveBy).toBe(EDITOR);
  });

  it('writes the gate history itself, even for a direct update, and never deletes the gate row', async () => {
    await openGate();
    await app.adGate.update({ where: { id: 1 }, data: { metaAccountRef: null, metaVerifiedOn: null, metaConfirmedBy: null, metaConfirmedAt: null } });
    expect((await app.adGateEvent.findMany({ orderBy: { at: 'asc' } })).map((e) => e.kind).sort()).toEqual(['LEGAL_SET', 'META_CLEARED', 'META_SET']);
    await expect(app.adGate.delete({ where: { id: 1 } })).rejects.toThrow(/never deleted/);
    await expect(db.owner.$executeRawUnsafe('TRUNCATE ad_gate')).rejects.toThrow(/never deleted/);
  });

  it('keeps the gate history append only, for every role', async () => {
    const e = await app.adGateEvent.create({ data: { kind: 'META_SET', by: BOSS, detail: 'account=1234567890' } });
    await expect(app.adGateEvent.create({ data: { kind: 'OTHER', by: BOSS } })).rejects.toThrow();
    await expect(app.adGateEvent.update({ where: { id: e.id }, data: { detail: 'x' } })).rejects.toThrow();
    await expect(app.adGateEvent.delete({ where: { id: e.id } })).rejects.toThrow();
    await expect(db.owner.$executeRawUnsafe('DELETE FROM ad_gate_events')).rejects.toThrow(/append only/);
    await expect(db.owner.$executeRawUnsafe('TRUNCATE ad_gate_events')).rejects.toThrow(/append only/);
  });

  it('runs the whole flow through the service: write, submit, a second person approves, the gate, LIVE, ENDED', async () => {
    vi.stubEnv('LEAD_FORM_LEGAL_ENTITY_ID', FORM_ENTITY);
    const c = await approved();
    await clear(c.id);
    const r = await review();
    const who = { sub: WRITER, role: 'MARKETING' };
    const boss = { sub: BOSS, role: 'DIREKTUR' };
    const boss2 = { sub: EDITOR, role: 'DIREKTUR' };
    const input = { campaignId, format: 'GAMBAR', headline: 'Jadi calon mitra', primaryText: 'Depot buka setiap hari pukul 07.00.', description: '', cta: 'DAFTAR', destination: 'FORMULIR', metaFormId: '', visualBrief: 'Foto depot.', planStart: START, planEnd: END, claimIds: [c.id] };
    const made = await createVariant(app, who, marketing, input);
    if (!made.ok) throw new Error(made.error);
    expect(await submitVariant(app, who, marketing, made.id)).toMatchObject({ ok: true });
    const row = await app.adVariant.findUniqueOrThrow({ where: { id: made.id }, include: { claims: { include: { claim: true } } } });
    const version = adVersion(row, row.claims.map((x) => x.claim));
    expect(await decideVariant(app, who, direksi, made.id, 'APPROVED', '', version)).toEqual({ ok: false, error: 'SAME_PERSON' });
    expect(await decideVariant(app, boss, direksi, made.id, 'APPROVED', '', version)).toMatchObject({ ok: true });
    expect(await markLive(app, who, marketing, made.id, TODAY, '')).toEqual({ ok: false, error: 'GATE_CLOSED' });
    expect(await saveGate(app, who, marketing, { kind: 'LEGAL_SET', reviewId: r.id })).toEqual({ ok: false, error: 'NOT_ALLOWED' });
    expect(await saveGate(app, boss, direksi, { kind: 'LEGAL_SET', reviewId: r.id })).toMatchObject({ ok: true });
    expect(await markLive(app, who, marketing, made.id, TODAY, '')).toEqual({ ok: false, error: 'GATE_CLOSED' }); // the account is still missing
    expect(await saveGate(app, boss, direksi, { kind: 'META_SET', accountRef: '1234567890', verifiedOn: START })).toEqual({ ok: false, error: 'GATE_PERSON' });
    expect(await saveGate(app, boss2, direksi, { kind: 'META_SET', accountRef: '1234567890', verifiedOn: START })).toMatchObject({ ok: true });
    expect(await markLive(app, who, marketing, made.id, TODAY, '987654321')).toMatchObject({ ok: true, done: 'LIVE' });
    expect(await app.adVariant.findUniqueOrThrow({ where: { id: made.id } })).toMatchObject({ status: 'LIVE', metaAdId: '987654321', liveBy: WRITER });
    expect(await markEnded(app, who, marketing, made.id, TODAY)).toMatchObject({ ok: true, done: 'ENDED' });
    expect((await app.adGateEvent.findMany({ orderBy: { at: 'asc' } })).map((e) => e.kind)).toEqual(['LEGAL_SET', 'META_SET']);
    expect((await app.agentWorkLog.findMany({ where: { agentId: 'iklan' } })).map((l) => l.kind).sort()).toEqual(['AD_APPROVED', 'AD_LIVE']);
  });
});
