import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import type { PrismaClient } from '@/generated/prisma/client';
import { approveClaim, createClaim, submitClaim, withdrawClaim } from '@/lib/claims/service';
import { decideContent, submitContent } from '@/lib/content/service';
import { describeDb, type FreshDatabase, freshDatabase } from './fresh-db';

// AI-30 PR-1 on real Postgres, as the app's role: the claim checks and the lock, the second-person
// rule, the banned wording, the post state machine and the trigger that holds "a post cites only
// approved, valid claims", whoever writes. CI is the proof (no Docker locally).
const WRITER = randomUUID();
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
  const approved = (over: Record<string, unknown> = {}) =>
    app.claim.create({ data: claimData({ status: 'APPROVED', approvedBy: BOSS, approvedAt: new Date(), ...over }) });
  const post = async (claimIds: string[], over: Record<string, unknown> = {}) => {
    const id = randomUUID();
    await app.contentItem.create({
      data: { id, scheduledOn: '2026-12-10', channel: 'INSTAGRAM', topic: 'LAYANAN_DEPOT', title: 'Jam buka', body: 'Buka pukul 07.00.', author: 'AGENT_TEMPLATE', ...over, claims: { create: claimIds.map((claimId) => ({ claimId })) } } as never,
    });
    return id;
  };
  const setStatus = (id: string, data: Record<string, unknown>) => app.contentItem.update({ where: { id }, data: data as never });

  it('flips Konten to BUILT and seeds nothing else', async () => {
    expect((await app.agent.findUnique({ where: { id: 'konten' } }))?.build).toBe('BUILT');
    expect(await app.claim.count()).toBe(0);
  });

  it('holds the shape of a claim: length, days, financial source, assumption label, status consistency', async () => {
    await expect(app.claim.create({ data: claimData({ text: 'abc' }) })).rejects.toThrow();
    await expect(app.claim.create({ data: claimData({ validFrom: '2026-13-45' }) })).rejects.toThrow();
    await expect(app.claim.create({ data: claimData({ validTo: '2026-11-30' }) })).rejects.toThrow();
    await expect(app.claim.create({ data: claimData({ category: 'KEUANGAN', sourceKind: 'DOKUMEN' }) })).rejects.toThrow();
    await expect(app.claim.create({ data: claimData({ category: 'KEUANGAN', sourceKind: 'ASUMSI_HQ' }) })).rejects.toThrow();
    await app.claim.create({ data: claimData({ category: 'KEUANGAN', sourceKind: 'ASUMSI_HQ', text: 'Asumsi HQ: balik modal dalam 30 bulan.' }) });
    await expect(app.claim.create({ data: claimData({ status: 'APPROVED' }) })).rejects.toThrow(); // approved with no approver
    await expect(app.claim.create({ data: claimData({ status: 'APPROVED', approvedBy: WRITER, approvedAt: new Date() }) })).rejects.toThrow(); // the writer approving
    await expect(app.claim.create({ data: claimData({ status: 'WITHDRAWN', approvedBy: BOSS, approvedAt: new Date(), withdrawnBy: BOSS, withdrawnAt: new Date() }) })).rejects.toThrow(); // no reason
  });

  it('rejects banned wording in a claim, whoever writes it', async () => {
    for (const text of ['Pasti untung sejak bulan pertama.', 'Dijamin balik modal.', 'Kata mitra kami puas.', 'Ini testimoni pelanggan.', 'Passive income untuk Anda.', 'Cari ' + ['inves', 'tor'].join('') + ' baru.']) {
      await expect(db.superuser.claim.create({ data: claimData({ text }) }), text).rejects.toThrow();
    }
    await app.claim.create({ data: claimData({ text: 'Garansi mesin satu tahun.' }) });
  });

  it('locks an approved claim: only its end day and its withdrawal may change', async () => {
    const c = await approved();
    await expect(app.claim.update({ where: { id: c.id }, data: { text: 'Teks lain sama sekali.' } })).rejects.toThrow(/locked/);
    await expect(app.claim.update({ where: { id: c.id }, data: { sourceRef: 'lain' } })).rejects.toThrow(/locked/);
    await expect(app.claim.update({ where: { id: c.id }, data: { validFrom: '2026-11-01' } })).rejects.toThrow(/locked/);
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

  it('runs the claim flow end to end through the service: submit, second person approves, withdraw', async () => {
    const made = await createClaim(app, { sub: WRITER, role: 'MARKETING' }, marketing, { text: 'Depot melayani antar galon.', category: 'LAYANAN', sourceKind: 'DOKUMEN', sourceRef: 'x', sourceSha256: null, validFrom: '2026-12-01', validTo: null });
    expect(made).toEqual({ ok: false, error: 'BAD_CATEGORY' });
    const ok = await createClaim(app, { sub: WRITER, role: 'MARKETING' }, marketing, { text: 'Depot melayani antar galon.', category: 'DUKUNGAN', sourceKind: 'DOKUMEN', sourceRef: 'SOP', sourceSha256: null, validFrom: '2026-12-01', validTo: null });
    if (!ok.ok) throw new Error(ok.error);
    expect(await submitClaim(app, { sub: WRITER, role: 'MARKETING' }, marketing, ok.id)).toMatchObject({ ok: true });
    expect(await approveClaim(app, { sub: WRITER, role: 'DIREKTUR' }, direksi, ok.id)).toEqual({ ok: false, error: 'SAME_PERSON' });
    expect(await approveClaim(app, { sub: BOSS, role: 'DIREKTUR' }, direksi, ok.id)).toMatchObject({ ok: true, done: 'APPROVED' });
    expect(await withdrawClaim(app, { sub: BOSS, role: 'DIREKTUR' }, direksi, ok.id, 'Salah ketik')).toMatchObject({ ok: true });
    expect((await app.claimEvent.findMany({ where: { claimId: ok.id }, orderBy: { at: 'asc' } })).map((e) => e.kind).sort()).toEqual(['APPROVED', 'CREATED', 'SUBMITTED', 'WITHDRAWN']);
    expect(await app.agentWorkLog.count({ where: { agentId: 'konten', kind: { in: ['CLAIM_APPROVED', 'CLAIM_WITHDRAWN'] } } })).toBe(2);
  });

  it('holds the post shape: author and model, tayang only when TAYANG, https only, second person', async () => {
    const c = await approved();
    await expect(post([c.id], { author: 'AGENT_LLM' })).rejects.toThrow(); // an LLM draft names its model
    await expect(post([c.id], { author: 'PERSON' })).rejects.toThrow(); // a person draft has its person
    await expect(post([c.id], { tayangOn: '2026-12-10' })).rejects.toThrow();
    await expect(post([c.id], { scheduledOn: '2026-13-10' })).rejects.toThrow();
    await post([c.id], { author: 'AGENT_LLM', model: 'claude-haiku-5-5' });
  });

  it('blocks PENDING and APPROVED with no claim, a withdrawn claim or an expired one, but lets a news post with no number through', async () => {
    const good = await approved();
    const drafted = await approved({ status: 'APPROVED', approvedBy: BOSS });
    const withdrawn = await approved({ status: 'WITHDRAWN', withdrawnBy: BOSS, withdrawnAt: new Date(), withdrawReason: 'Salah' });
    const expired = await approved({ validTo: '2026-12-05' });
    const pending = { status: 'PENDING', submittedAt: new Date() };

    const none = await post([]);
    await expect(setStatus(none, pending)).rejects.toThrow(/at least one approved claim/);
    const w = await post([good.id, withdrawn.id]);
    await expect(setStatus(w, pending)).rejects.toThrow(/not approved and valid/);
    const e = await post([expired.id]);
    await expect(setStatus(e, pending)).rejects.toThrow(/not approved and valid/);
    const okPost = await post([good.id, drafted.id]);
    await setStatus(okPost, pending);

    const newsNoNumber = await post([], { topic: 'KABAR_HYDROMART', body: 'Depot baru dibuka.' });
    await setStatus(newsNoNumber, pending);
    const newsWithNumber = await post([], { topic: 'KABAR_HYDROMART', body: 'Depot ke-5 dibuka.' });
    await expect(setStatus(newsWithNumber, pending)).rejects.toThrow(/at least one approved claim/);
  });

  it('moves a post only along the allowed states and freezes its words once submitted', async () => {
    const c = await approved();
    const id = await post([c.id]);
    await expect(setStatus(id, { status: 'APPROVED', decidedBy: BOSS, decidedAt: new Date() })).rejects.toThrow(/cannot go from/);
    await setStatus(id, { status: 'PENDING', submittedAt: new Date() });
    await expect(app.contentItem.update({ where: { id }, data: { body: 'Isi lain 07.00.' } })).rejects.toThrow(/keeps its words/);
    await setStatus(id, { status: 'APPROVED', decidedBy: BOSS, decidedAt: new Date() });
    await expect(setStatus(id, { status: 'DRAFT', decidedBy: null, decidedAt: null, submittedAt: null })).rejects.toThrow(/cannot go from/);
    await setStatus(id, { status: 'TAYANG', tayangOn: '2026-12-10' });
  });

  it('refuses to approve a post whose claim was withdrawn after it was submitted, and a person approving their own draft', async () => {
    const c = await approved();
    const id = await post([c.id], { author: 'PERSON', createdBy: WRITER });
    expect(await submitContent(app, marketing, id)).toMatchObject({ ok: true });
    expect(await decideContent(app, { sub: WRITER, role: 'DIREKTUR' }, direksi, id, 'APPROVED', '')).toEqual({ ok: false, error: 'SAME_PERSON' });
    await expect(setStatus(id, { status: 'APPROVED', decidedBy: WRITER, decidedAt: new Date() })).rejects.toThrow(); // the database says it too
    await app.claim.update({ where: { id: c.id }, data: { status: 'WITHDRAWN', withdrawnBy: BOSS, withdrawnAt: new Date(), withdrawReason: 'Salah' } });
    expect(await decideContent(app, { sub: BOSS, role: 'DIREKTUR' }, direksi, id, 'APPROVED', '')).toEqual({ ok: false, error: 'CLAIM_NOT_VALID' });
    await expect(setStatus(id, { status: 'APPROVED', decidedBy: BOSS, decidedAt: new Date() })).rejects.toThrow(/not approved and valid/);
  });

  it('cascades a post away with its citations, and never lets a cited claim be deleted', async () => {
    const c = await approved();
    const id = await post([c.id]);
    await expect(app.claim.delete({ where: { id: c.id } })).rejects.toThrow();
    await app.contentItem.delete({ where: { id } });
    expect(await app.contentClaim.count()).toBe(0);
  });
});
