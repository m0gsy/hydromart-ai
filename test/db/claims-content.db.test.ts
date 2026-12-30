import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';

import type { PrismaClient } from '@/generated/prisma/client';
import { claimVersion } from '@/lib/claims/rules';
import { approveClaim, createClaim, submitClaim, withdrawClaim } from '@/lib/claims/service';
import { contentVersion } from '@/lib/content/rules';
import { approveByChecks, decideContent, markTayang, submitContent, takeBackContent } from '@/lib/content/service';
import { describeDb, type FreshDatabase, freshDatabase } from './fresh-db';

// AI-30 PR-1 on real Postgres, as the app's role: the claim checks and the lock, the second-person
// rules, the banned wording, the post state machine and the trigger that holds "a post cites only
// approved, valid claims", whoever writes. Every APPROVED/PENDING row is reached through the real path
// (insert a DRAFT, then update), because the insert guards refuse any other way in. CI is the proof.
const WRITER = randomUUID();
const EDITOR = randomUUID();
const BOSS = randomUUID();
const marketing = { read: true, manage: false, stop: false, role: 'MARKETING' };
const direksi = { read: true, manage: true, stop: true, role: 'DIREKTUR' };

describeDb('AI-30: claims and content on real Postgres', () => {
  let db: FreshDatabase;
  let app: PrismaClient;
  beforeAll(async () => {
    db = await freshDatabase();
    app = db.app;
  }, 180_000);
  afterAll(async () => db?.drop());
  beforeEach(async () => {
    await db.superuser.$transaction(async (tx) => {
      await tx.$executeRawUnsafe('SET LOCAL session_replication_role = replica');
      for (const table of ['content_claims', 'content_items', 'claim_events', 'claims', 'agent_work_logs']) await tx.$executeRawUnsafe(`DELETE FROM ${table}`);
    });
  });

  const claimData = (over: Record<string, unknown> = {}) => ({
    id: randomUUID(),
    text: 'Depot buka setiap hari pukul 07.00.',
    category: 'PRODUK' as const,
    sourceKind: 'DOKUMEN' as const,
    sourceRef: 'SOP depot versi 2026-11',
    validFrom: '2026-12-01',
    createdBy: WRITER,
    ...over,
  });
  /** A DRAFT, then APPROVED by a second person: the only way in. */
  const approved = async (over: Record<string, unknown> = {}) => {
    const c = await app.claim.create({ data: claimData(over) });
    return app.claim.update({ where: { id: c.id }, data: { status: 'APPROVED', approvedBy: BOSS, approvedAt: new Date() } });
  };
  const withdrawn = async (over: Record<string, unknown> = {}) => {
    const c = await approved(over);
    return app.claim.update({ where: { id: c.id }, data: { status: 'WITHDRAWN', withdrawnBy: BOSS, withdrawnAt: new Date(), withdrawReason: 'Salah' } });
  };
  /** A DRAFT post that cites the claims (the citations go in while it is a draft). */
  const post = async (claimIds: string[], over: Record<string, unknown> = {}) => {
    const id = randomUUID();
    await app.contentItem.create({
      data: { id, scheduledOn: '2026-12-10', channel: 'INSTAGRAM', topic: 'LAYANAN_DEPOT', title: 'Jam buka', body: 'Buka pukul 07.00.', author: 'AGENT_TEMPLATE', ...over, claims: { create: claimIds.map((claimId) => ({ claimId })) } } as never,
    });
    return id;
  };
  const setStatus = (id: string, data: Record<string, unknown>) => app.contentItem.update({ where: { id }, data: data as never });
  const submit = (id: string, by = EDITOR) => setStatus(id, { status: 'PENDING', submittedAt: new Date(), submittedBy: by });
  const approve = (id: string, by = BOSS) => setStatus(id, { status: 'APPROVED', decidedBy: by, decidedAt: new Date() });

  it('flips Konten to BUILT and seeds nothing else', async () => {
    expect((await app.agent.findUnique({ where: { id: 'konten' } }))?.build).toBe('BUILT');
    expect(await app.claim.count()).toBe(0);
  });

  it('refuses a claim or a post inserted in any state but DRAFT, so no update trigger is walked round', async () => {
    await expect(app.claim.create({ data: { ...claimData(), status: 'APPROVED', approvedBy: BOSS, approvedAt: new Date() } })).rejects.toThrow(/always a draft/);
    await expect(app.claim.create({ data: { ...claimData(), status: 'WITHDRAWN', approvedBy: BOSS, approvedAt: new Date(), withdrawnBy: BOSS, withdrawnAt: new Date(), withdrawReason: 'x' } })).rejects.toThrow(/always a draft/);
    const base = { scheduledOn: '2026-12-10', channel: 'INSTAGRAM', topic: 'LAYANAN_DEPOT', title: 'a', body: 'b', author: 'AGENT_TEMPLATE' } as const;
    await expect(db.superuser.contentItem.create({ data: { ...base, status: 'PENDING', submittedAt: new Date(), submittedBy: EDITOR } })).rejects.toThrow(/always a draft/);
    await expect(db.superuser.contentItem.create({ data: { ...base, status: 'APPROVED', decidedBy: BOSS, decidedAt: new Date() } })).rejects.toThrow(/always a draft/);
    expect(await app.claim.count()).toBe(0);
    expect(await app.contentItem.count()).toBe(0);
  });

  it('holds the shape of a claim: length, days, financial source, assumption label, status consistency', async () => {
    await expect(app.claim.create({ data: claimData({ text: 'abc' }) })).rejects.toThrow();
    await expect(app.claim.create({ data: claimData({ validFrom: '2026-13-45' }) })).rejects.toThrow();
    await expect(app.claim.create({ data: claimData({ validTo: '2026-11-30' }) })).rejects.toThrow();
    await expect(app.claim.create({ data: claimData({ category: 'KEUANGAN', sourceKind: 'DOKUMEN' }) })).rejects.toThrow();
    await expect(app.claim.create({ data: claimData({ category: 'KEUANGAN', sourceKind: 'ASUMSI_HQ' }) })).rejects.toThrow();
    await app.claim.create({ data: claimData({ category: 'KEUANGAN', sourceKind: 'ASUMSI_HQ', text: 'Asumsi HQ: balik modal dalam 30 bulan.' }) });
    const c = await app.claim.create({ data: claimData() });
    await expect(app.claim.update({ where: { id: c.id }, data: { status: 'APPROVED' } })).rejects.toThrow(); // approved with no approver
    await expect(app.claim.update({ where: { id: c.id }, data: { status: 'APPROVED', approvedBy: WRITER, approvedAt: new Date() } })).rejects.toThrow(); // the writer approving
    await expect(app.claim.update({ where: { id: c.id }, data: { status: 'WITHDRAWN', approvedBy: BOSS, approvedAt: new Date(), withdrawnBy: BOSS, withdrawnAt: new Date() } })).rejects.toThrow(); // no reason
  });

  it('refuses an approver who is the last editor of the claim', async () => {
    const c = await app.claim.create({ data: claimData({ lastEditedBy: BOSS }) });
    await expect(app.claim.update({ where: { id: c.id }, data: { status: 'APPROVED', approvedBy: BOSS, approvedAt: new Date() } })).rejects.toThrow();
    await app.claim.update({ where: { id: c.id }, data: { status: 'APPROVED', approvedBy: EDITOR, approvedAt: new Date() } });
  });

  it('rejects banned wording in a claim, whoever writes it, across any whitespace', async () => {
    for (const text of ['Pasti untung sejak bulan pertama.', 'Dijamin balik modal.', 'Kata mitra kami puas.', 'Ini testimoni pelanggan.', 'Passive income untuk Anda.', 'Cari ' + ['inves', 'tor'].join('') + ' baru.', 'Pasti  untung ya.', 'Pasti\nuntung ya.', 'Pasti untung ya.', 'Balik modal   pasti ya.']) {
      await expect(db.superuser.claim.create({ data: claimData({ text }) }), text).rejects.toThrow();
    }
    await app.claim.create({ data: claimData({ text: 'Garansi mesin satu tahun.' }) });
  });

  it('locks an approved claim: only its end day and its withdrawal may change', async () => {
    const c = await approved();
    await expect(app.claim.update({ where: { id: c.id }, data: { text: 'Teks lain sama sekali.' } })).rejects.toThrow(/locked/);
    await expect(app.claim.update({ where: { id: c.id }, data: { sourceRef: 'lain' } })).rejects.toThrow(/locked/);
    await expect(app.claim.update({ where: { id: c.id }, data: { validFrom: '2026-11-01' } })).rejects.toThrow(/locked/);
    await expect(app.claim.update({ where: { id: c.id }, data: { lastEditedBy: EDITOR } })).rejects.toThrow(/locked/);
    await app.claim.update({ where: { id: c.id }, data: { validTo: '2026-12-31' } });
    await app.claim.update({ where: { id: c.id }, data: { status: 'WITHDRAWN', withdrawnBy: BOSS, withdrawnAt: new Date(), withdrawReason: 'Harga berubah' } });
    await expect(app.claim.update({ where: { id: c.id }, data: { validTo: '2026-12-30' } })).rejects.toThrow(/withdrawn/);
  });

  it('keeps the claim history append only', async () => {
    const c = await approved();
    const e = await app.claimEvent.create({ data: { claimId: c.id, kind: 'CREATED', by: WRITER } });
    await expect(app.claimEvent.update({ where: { id: e.id }, data: { note: 'x' } })).rejects.toThrow();
    await expect(app.claimEvent.delete({ where: { id: e.id } })).rejects.toThrow();
    await expect(db.owner.$executeRawUnsafe('DELETE FROM claim_events')).rejects.toThrow(/append only/);
    await expect(db.owner.$executeRawUnsafe('TRUNCATE claim_events')).rejects.toThrow(/append only/);
  });

  it('runs the claim flow through the service: submit, a second person approves what they opened, withdraw', async () => {
    const who = { sub: WRITER, role: 'MARKETING' };
    const bad = await createClaim(app, who, marketing, { text: 'Depot melayani antar galon.', category: 'LAYANAN', sourceKind: 'DOKUMEN', sourceRef: 'x', sourceSha256: null, validFrom: '2026-12-01', validTo: null });
    expect(bad).toEqual({ ok: false, error: 'BAD_CATEGORY' });
    const made = await createClaim(app, who, marketing, { text: 'Depot melayani antar galon.', category: 'DUKUNGAN', sourceKind: 'DOKUMEN', sourceRef: 'SOP', sourceSha256: null, validFrom: '2026-12-01', validTo: null });
    if (!made.ok) throw new Error(made.error);
    const version = async () => claimVersion((await app.claim.findUniqueOrThrow({ where: { id: made.id } })) as never);
    expect(await approveClaim(app, { sub: BOSS, role: 'DIREKTUR' }, direksi, made.id, await version())).toEqual({ ok: false, error: 'WRONG_STATE' }); // not submitted
    expect(await submitClaim(app, who, marketing, made.id)).toMatchObject({ ok: true });
    const seen = await version();
    expect(await approveClaim(app, { sub: WRITER, role: 'DIREKTUR' }, direksi, made.id, seen)).toEqual({ ok: false, error: 'SAME_PERSON' });
    expect(await approveClaim(app, { sub: BOSS, role: 'DIREKTUR' }, direksi, made.id, 'deadbeefdeadbeef')).toEqual({ ok: false, error: 'STALE' });
    expect(await approveClaim(app, { sub: BOSS, role: 'DIREKTUR' }, direksi, made.id, seen)).toMatchObject({ ok: true, done: 'APPROVED' });
    expect(await withdrawClaim(app, { sub: BOSS, role: 'DIREKTUR' }, direksi, made.id, 'Salah ketik')).toMatchObject({ ok: true });
    expect((await app.claimEvent.findMany({ where: { claimId: made.id } })).map((e) => e.kind).sort()).toEqual(['APPROVED', 'CREATED', 'SUBMITTED', 'WITHDRAWN']);
    expect(await app.agentWorkLog.count({ where: { agentId: 'konten', kind: { in: ['CLAIM_APPROVED', 'CLAIM_WITHDRAWN'] } } })).toBe(2);
  });

  it('holds the post shape: author and model, tayang only when TAYANG, a real day', async () => {
    const c = await approved();
    await expect(post([c.id], { author: 'AGENT_LLM' })).rejects.toThrow(); // an LLM draft names its model
    await expect(post([c.id], { author: 'PERSON' })).rejects.toThrow(); // a person draft has its person
    await expect(post([c.id], { tayangOn: '2026-12-10' })).rejects.toThrow();
    await expect(post([c.id], { scheduledOn: '2026-13-10' })).rejects.toThrow();
    await post([c.id], { author: 'AGENT_LLM', model: 'claude-haiku-5-5' });
  });

  it('blocks PENDING and APPROVED with no claim, a withdrawn claim or an expired one, but lets a news post with no number through', async () => {
    const good = await approved();
    const other = await approved();
    const gone = await withdrawn();
    const expired = await approved({ validTo: '2026-12-05' });

    await expect(submit(await post([]))).rejects.toThrow(/at least one approved claim/);
    await expect(submit(await post([good.id, gone.id]))).rejects.toThrow(/not approved and valid/);
    await expect(submit(await post([expired.id]))).rejects.toThrow(/not approved and valid/);
    await submit(await post([good.id, other.id]));

    await submit(await post([], { topic: 'KABAR_HYDROMART', body: 'Depot baru dibuka.' }));
    await expect(submit(await post([], { topic: 'KABAR_HYDROMART', body: 'Depot ke-5 dibuka.' }))).rejects.toThrow(/at least one approved claim/);
  });

  it('moves a post only along the allowed states and freezes its words once submitted', async () => {
    const c = await approved();
    const id = await post([c.id]);
    await expect(approve(id)).rejects.toThrow(/cannot go from/);
    await submit(id);
    await expect(app.contentItem.update({ where: { id }, data: { body: 'Isi lain 07.00.' } })).rejects.toThrow(/keeps its words/);
    await expect(app.contentItem.update({ where: { id }, data: { visualBrief: 'Lain.' } })).rejects.toThrow(/keeps its words/);
    await approve(id);
    await expect(setStatus(id, { status: 'DRAFT', decidedBy: null, decidedAt: null, submittedAt: null, submittedBy: null })).rejects.toThrow(/cannot go from/);
    await expect(setStatus(id, { status: 'REJECTED', decidedBy: BOSS, decidedAt: new Date(), rejectNote: 'x' })).rejects.toThrow(/cannot go from/); // only for a withdrawn claim
    await setStatus(id, { status: 'TAYANG', tayangOn: '2026-12-10' });
  });

  it('approves only by a person who did not write, submit or last edit the post, an agent draft included', async () => {
    const c = await approved();
    const own = await post([c.id], { author: 'PERSON', createdBy: WRITER });
    await submit(own);
    await expect(approve(own, WRITER)).rejects.toThrow();
    await expect(approve(own, EDITOR)).rejects.toThrow(); // the submitter
    await approve(own, BOSS);

    const agent = await post([c.id], { lastEditedBy: WRITER });
    await submit(agent, EDITOR);
    await expect(approve(agent, WRITER)).rejects.toThrow(); // the person who last edited the agent draft
    await expect(approve(agent, EDITOR)).rejects.toThrow(); // the person who submitted it
    await approve(agent, BOSS);
    await expect(setStatus(await post([c.id]), { status: 'PENDING', submittedAt: new Date() })).rejects.toThrow(); // PENDING with no submitter
  });

  it('refuses to approve a post whose claim was withdrawn after it was submitted', async () => {
    const c = await approved();
    const id = await post([c.id], { author: 'PERSON', createdBy: WRITER });
    expect(await submitContent(app, { sub: EDITOR, role: 'MARKETING' }, marketing, id)).toMatchObject({ ok: true });
    const seen = async () => {
      const i = await app.contentItem.findUniqueOrThrow({ where: { id }, include: { claims: { include: { claim: true } } } });
      return contentVersion(i as never, i.claims.map((x) => x.claim));
    };
    expect(await decideContent(app, { sub: WRITER, role: 'DIREKTUR' }, direksi, id, 'APPROVED', '', await seen())).toEqual({ ok: false, error: 'SAME_PERSON' });
    expect(await decideContent(app, { sub: EDITOR, role: 'DIREKTUR' }, direksi, id, 'APPROVED', '', await seen())).toEqual({ ok: false, error: 'SAME_PERSON' });
    const before = await seen();
    await app.claim.update({ where: { id: c.id }, data: { status: 'WITHDRAWN', withdrawnBy: BOSS, withdrawnAt: new Date(), withdrawReason: 'Salah' } });
    expect(await decideContent(app, { sub: BOSS, role: 'DIREKTUR' }, direksi, id, 'APPROVED', '', before)).toEqual({ ok: false, error: 'STALE' });
    expect(await decideContent(app, { sub: BOSS, role: 'DIREKTUR' }, direksi, id, 'APPROVED', '', await seen())).toEqual({ ok: false, error: 'CLAIM_NOT_VALID' });
    await expect(approve(id)).rejects.toThrow(/not approved and valid/);
  });

  it('fixes what a post cites once it is submitted: no citation added or removed outside DRAFT and REJECTED', async () => {
    const c = await approved();
    const d = await approved();
    const id = await post([c.id]);
    await app.contentClaim.create({ data: { contentId: id, claimId: d.id } }); // a draft may still change
    await app.contentClaim.delete({ where: { contentId_claimId: { contentId: id, claimId: d.id } } });
    await submit(id);
    await expect(app.contentClaim.create({ data: { contentId: id, claimId: d.id } })).rejects.toThrow(/cannot change/);
    await expect(app.contentClaim.delete({ where: { contentId_claimId: { contentId: id, claimId: c.id } } })).rejects.toThrow(/cannot change/);
    await setStatus(id, { status: 'REJECTED', decidedBy: BOSS, decidedAt: new Date(), rejectNote: 'Perbaiki' });
    await app.contentClaim.create({ data: { contentId: id, claimId: d.id } }); // a rejected post may change again
  });

  it('sends an approved post back to REJECTED when a claim it cites is withdrawn, so it needs a fresh approval', async () => {
    const c = await approved();
    const id = await post([c.id]);
    await submit(id);
    await approve(id);
    const live = await post([c.id]);
    await submit(live);
    await approve(live);
    await setStatus(live, { status: 'TAYANG', tayangOn: '2026-12-10' });
    expect(await withdrawClaim(app, { sub: BOSS, role: 'DIREKTUR' }, direksi, c.id, 'Harga berubah')).toMatchObject({ ok: true });
    expect(await app.contentItem.findUniqueOrThrow({ where: { id } })).toMatchObject({ status: 'REJECTED', decidedBy: BOSS, rejectNote: `Klaim yang dikutip ditarik: ${c.id.slice(0, 8)}` });
    expect((await app.contentItem.findUniqueOrThrow({ where: { id: live } })).status).toBe('TAYANG'); // already live: left alone
  });

  it('rechecks every cited claim on the day a post went live', async () => {
    const c = await approved({ validTo: '2026-12-12' });
    const id = await post([c.id]);
    await submit(id);
    await approve(id);
    await expect(setStatus(id, { status: 'TAYANG', tayangOn: '2026-12-13' })).rejects.toThrow(/not approved and valid/);
    expect(await markTayang(app, marketing, id, '2026-12-13', '')).toEqual({ ok: false, error: 'CLAIM_NOT_VALID' });
    expect(await markTayang(app, marketing, id, '2026-12-12', '')).toMatchObject({ ok: true, done: 'TAYANG' });
  });

  it('approves an agent draft that passes the checks, with no decider, and leaves the rest', async () => {
    const c = await approved();
    const good = await post([c.id]);
    const stray = await post([c.id], { body: 'Buka pukul 09.00.' });
    const edited = await post([c.id], { lastEditedBy: WRITER });
    const past = await post([c.id], { scheduledOn: '2026-12-01' });
    const now = new Date('2026-12-05T00:00:00Z');
    expect(await approveByChecks(app, now)).toBe(1);
    expect(await approveByChecks(app, now)).toBe(0);
    expect(await app.contentItem.findUniqueOrThrow({ where: { id: good } })).toMatchObject({ status: 'APPROVED', decidedBy: null, decidedAt: now });
    for (const id of [stray, edited, past]) expect((await app.contentItem.findUniqueOrThrow({ where: { id } })).status).toBe('DRAFT');
    expect(await app.agentWorkLog.count({ where: { kind: 'CONTENT_AUTO_APPROVED' } })).toBe(1);
    expect(await markTayang(app, marketing, good, '2026-12-10', '')).toMatchObject({ ok: true, done: 'TAYANG' });
  });

  it('allows no decider only for an untouched agent post, and holds that in the database', async () => {
    const c = await approved();
    const nobody = (id: string) => setStatus(id, { status: 'APPROVED', decidedBy: null, decidedAt: new Date() });
    await expect(nobody(await post([c.id], { author: 'PERSON', createdBy: WRITER }))).rejects.toThrow();
    for (const over of [{ author: 'PERSON', createdBy: WRITER }, { lastEditedBy: WRITER }]) {
      const id = await post([c.id], over);
      await submit(id);
      await expect(nobody(id)).rejects.toThrow(); // PENDING: the constraints refuse it
    }
    await expect(nobody(await post([c.id], { lastEditedBy: WRITER }))).rejects.toThrow();
    await expect(setStatus(await post([c.id]), { status: 'APPROVED', decidedAt: null })).rejects.toThrow();
    await expect(approve(await post([c.id]))).rejects.toThrow(/cannot go from DRAFT/); // a person still approves only a submitted post
    await expect(nobody(await post([c.id], { channel: 'GOOGLE_BUSINESS' }))).rejects.toThrow(/cannot go from DRAFT/);
    await expect(nobody(await post([c.id], { format: 'VIDEO', channel: 'TIKTOK' }))).rejects.toThrow(/cannot go from DRAFT/);
    await nobody(await post([c.id]));
  });

  it('takes an automatic approval back to DRAFT, never one a person gave', async () => {
    const c = await approved();
    const id = await post([c.id]);
    const now = new Date('2026-12-05T00:00:00Z');
    expect(await approveByChecks(app, now)).toBe(1);
    expect(await takeBackContent(app, { sub: BOSS, role: 'DIREKTUR' }, direksi, id, now)).toMatchObject({ ok: true, done: 'TAKEN_BACK' });
    expect(await app.contentItem.findUniqueOrThrow({ where: { id } })).toMatchObject({ status: 'DRAFT', decidedAt: null, decidedBy: null, lastEditedBy: BOSS });
    expect(await approveByChecks(app, now)).toBe(0);
    const byPerson = await post([c.id]);
    await submit(byPerson);
    await approve(byPerson);
    await expect(setStatus(byPerson, { status: 'DRAFT', decidedBy: null, decidedAt: null, submittedAt: null, submittedBy: null })).rejects.toThrow(/cannot go from APPROVED/);
  });

  it('cascades a post away with its citations, and never lets a cited claim be deleted', async () => {
    const c = await approved();
    const id = await post([c.id]);
    await expect(app.claim.delete({ where: { id: c.id } })).rejects.toThrow();
    await app.contentItem.delete({ where: { id } });
    expect(await app.contentClaim.count()).toBe(0);
  });
});
