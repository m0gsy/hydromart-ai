import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';

import type { PrismaClient } from '@/generated/prisma/client';
import { createNextVariantVersion, requestVariantRevision } from '@/lib/ads/service';
import { newRefCode } from '@/lib/attribution/rules';
import { createNextContentVersion, decideContent, requestContentRevision, updateContent } from '@/lib/content/service';
import { addDays, wibDate } from '@/lib/read/format';
import { describeDb, type FreshDatabase, freshDatabase } from './fresh-db';

// AK-7a on real Postgres, as the app's role: "Minta revisi" closes a post or an ad variant as REVISI (note 1 to 500, the rule that
// failed optional), nobody approves or edits it afterwards, a second person asks for it (never who wrote, submitted or last edited
// it), and the next version is a new DRAFT linked both ways, one per row. Every PENDING row is reached through the real path (a
// DRAFT, then updates), because the insert guards refuse any other way in. CI is the proof.
const WRITER = randomUUID();
const EDITOR = randomUUID();
const BOSS = randomUUID();
const marketing = { kind: 'ok' as const, read: true, manage: false, stop: false, role: 'MARKETING' };
const direksi = { kind: 'ok' as const, read: true, manage: true, stop: true, role: 'DIREKTUR' };
const who = (sub: string, role = 'DIREKTUR') => ({ sub, role });
const TODAY = wibDate(Date.now());
const START = addDays(TODAY, -1);
const END = addDays(TODAY, 30);

describeDb('AK-7a: revision requests and versions on real Postgres', () => {
  let db: FreshDatabase;
  let app: PrismaClient;
  let campaignId: string;
  let n = 0;
  beforeAll(async () => {
    db = await freshDatabase();
    app = db.app;
  }, 180_000);
  afterAll(async () => db?.drop());
  beforeEach(async () => {
    await db.superuser.$transaction(async (tx) => {
      await tx.$executeRawUnsafe('SET LOCAL session_replication_role = replica');
      for (const table of ['content_claims', 'video_assets', 'ad_variant_claims', 'ad_variants', 'ad_campaigns', 'content_items', 'claims', 'agent_work_logs']) await tx.$executeRawUnsafe(`DELETE FROM ${table}`);
    });
    campaignId = (await app.adCampaign.create({ data: { code: `camp-${randomUUID().slice(0, 8)}`, name: 'Kampanye', objective: 'FORMULIR', createdBy: WRITER } })).id;
  });

  const approvedClaim = async () => {
    const c = await app.claim.create({ data: { id: randomUUID(), text: 'Depot buka setiap hari pukul 07.00.', category: 'PRODUK', sourceKind: 'DOKUMEN', sourceRef: 'SOP depot versi 2026-11', validFrom: '2026-01-01', createdBy: WRITER } });
    return app.claim.update({ where: { id: c.id }, data: { status: 'APPROVED', approvedBy: BOSS, approvedAt: new Date() } });
  };
  /** A PENDING post written by WRITER, submitted by EDITOR. */
  const pendingPost = async () => {
    const c = await approvedClaim();
    const id = randomUUID();
    await app.contentItem.create({
      data: { id, scheduledOn: addDays(TODAY, 5), channel: 'INSTAGRAM', topic: 'LAYANAN_DEPOT', title: `Jam buka ${++n}`, body: 'Buka pukul 07.00.', author: 'PERSON', createdBy: WRITER, lastEditedBy: WRITER, claims: { create: [{ claimId: c.id }] } } as never,
    });
    await app.contentItem.update({ where: { id }, data: { status: 'PENDING', submittedAt: new Date(), submittedBy: EDITOR } });
    return id;
  };
  const pendingAd = async () => {
    const c = await approvedClaim();
    const id = randomUUID();
    await app.adVariant.create({
      data: { id, campaignId, code: `a-${newRefCode()}`, headline: `Judul ${++n}`, primaryText: 'Depot buka setiap hari pukul 07.00.', cta: 'DAFTAR', destination: 'FORMULIR', planStart: START, planEnd: END, author: 'PERSON', createdBy: WRITER, lastEditedBy: WRITER, claims: { create: [{ claimId: c.id }] } } as never,
    });
    await app.adVariant.update({ where: { id }, data: { status: 'PENDING', submittedAt: new Date(), submittedBy: EDITOR } });
    return id;
  };

  it('closes a post as REVISI with the note and the rule, and writes the work log', async () => {
    const id = await pendingPost();
    expect(await requestContentRevision(app, who(BOSS), direksi, id, '  Tambahkan sumber angka.  ', 'numbers')).toEqual({ ok: true, done: 'REVISION', id });
    expect(await app.contentItem.findUnique({ where: { id } })).toMatchObject({ status: 'REVISI', revisionNote: 'Tambahkan sumber angka.', rejectRule: 'numbers', decidedBy: BOSS, rejectNote: null, version: 1 });
    expect(await app.agentWorkLog.count({ where: { kind: 'CONTENT_REVISION' } })).toBe(1);
  });

  it('checks the note, the rule, the access, the person and the state', async () => {
    const id = await pendingPost();
    expect(await requestContentRevision(app, who(BOSS), direksi, id, '', '')).toEqual({ ok: false, error: 'REVISION_NOTE' });
    expect(await requestContentRevision(app, who(BOSS), direksi, id, 'x'.repeat(501), '')).toEqual({ ok: false, error: 'REVISION_NOTE' });
    expect(await requestContentRevision(app, who(BOSS), direksi, id, 'Hubungi 081234567890', '')).toEqual({ ok: false, error: 'REVISION_NOTE' });
    expect(await requestContentRevision(app, who(BOSS), direksi, id, 'Ubah ya', 'nonsense')).toEqual({ ok: false, error: 'BAD_RULE' });
    expect(await requestContentRevision(app, who(WRITER, 'MARKETING'), marketing, id, 'Ubah ya', '')).toEqual({ ok: false, error: 'NOT_ALLOWED' });
    for (const person of [WRITER, EDITOR]) expect(await requestContentRevision(app, who(person), direksi, id, 'Ubah ya', '')).toEqual({ ok: false, error: 'SAME_PERSON' });
    expect(await app.contentItem.findUnique({ where: { id }, select: { status: true } })).toEqual({ status: 'PENDING' });
    await requestContentRevision(app, who(BOSS), direksi, id, 'Ubah ya', '');
    expect(await requestContentRevision(app, who(BOSS), direksi, id, 'Ubah lagi', '')).toEqual({ ok: false, error: 'WRONG_STATE' });
  });

  it('keeps a REVISI post closed: no approval, no edit, no words, no new decision, in the service and in the database', async () => {
    const id = await pendingPost();
    await requestContentRevision(app, who(BOSS), direksi, id, 'Ubah ya', 'wording');
    expect(await decideContent(app, who(BOSS), direksi, id, 'APPROVED', '', '')).toEqual({ ok: false, error: 'WRONG_STATE' });
    expect(await decideContent(app, who(BOSS), direksi, id, 'REJECTED', 'Tolak', '')).toEqual({ ok: false, error: 'WRONG_STATE' });
    const input = { scheduledOn: addDays(TODAY, 5), channel: 'INSTAGRAM', format: 'POSTINGAN', topic: 'LAYANAN_DEPOT', title: 'Baru', body: 'Baru', visualBrief: '', claimIds: [] };
    expect(await updateContent(app, who(WRITER, 'MARKETING'), marketing, id, input)).toEqual({ ok: false, error: 'WRONG_STATE' });
    for (const status of ['APPROVED', 'REJECTED', 'PENDING', 'DRAFT', 'TAYANG']) await expect(app.contentItem.update({ where: { id }, data: { status, decidedBy: BOSS, decidedAt: new Date(), rejectNote: 'x', submittedAt: new Date(), submittedBy: EDITOR, tayangOn: TODAY } as never }), status).rejects.toThrow();
    await expect(app.contentItem.update({ where: { id }, data: { title: 'Lain' } })).rejects.toThrow(/keeps its words/);
    await expect(app.contentItem.update({ where: { id }, data: { revisionNote: 'Lain' } })).rejects.toThrow(/closed/);
    await expect(app.contentItem.update({ where: { id }, data: { rejectRule: 'claims' } })).rejects.toThrow(/closed/);
    await expect(app.contentClaim.deleteMany({ where: { contentId: id } })).rejects.toThrow(/cannot change/);
  });

  it('holds the shape in the database: the second person, the note, the rule, the version', async () => {
    const id = await pendingPost();
    const revise = (data: Record<string, unknown>) => app.contentItem.update({ where: { id }, data: { status: 'REVISI', decidedBy: BOSS, decidedAt: new Date(), revisionNote: 'Ubah', ...data } as never });
    await expect(revise({ decidedBy: WRITER })).rejects.toThrow(); // the writer
    await expect(revise({ decidedBy: EDITOR })).rejects.toThrow(); // the submitter
    await expect(revise({ revisionNote: null })).rejects.toThrow();
    await expect(revise({ revisionNote: '' })).rejects.toThrow();
    await expect(revise({ revisionNote: 'x'.repeat(501) })).rejects.toThrow();
    await expect(revise({ rejectRule: 'Claims' })).rejects.toThrow();
    await expect(revise({ rejectRule: 'x'.repeat(21) })).rejects.toThrow();
    await expect(revise({ rejectNote: 'Tolak' })).rejects.toThrow();
    await expect(app.contentItem.update({ where: { id }, data: { revisionNote: 'Ubah' } })).rejects.toThrow(); // a note without REVISI
    await expect(app.contentItem.update({ where: { id }, data: { version: 2 } })).rejects.toThrow(); // v2 with no earlier row
    await expect(app.contentItem.update({ where: { id }, data: { previousVersionId: id } })).rejects.toThrow();
    await revise({ rejectRule: 'claims' });
  });

  it('makes the next version of a REVISI post: a DRAFT with the citations, linked both ways, one per row', async () => {
    const id = await pendingPost();
    expect(await createNextContentVersion(app, who(WRITER, 'MARKETING'), marketing, id)).toEqual({ ok: false, error: 'WRONG_STATE' }); // not REVISI yet
    await requestContentRevision(app, who(BOSS), direksi, id, 'Ubah ya', '');
    expect(await createNextContentVersion(app, who(WRITER, 'MARKETING'), { ...marketing, manage: false, role: 'LAINNYA' }, id)).toEqual({ ok: false, error: 'NOT_ALLOWED' });
    const r = await createNextContentVersion(app, who(WRITER, 'MARKETING'), marketing, id);
    expect(r).toMatchObject({ ok: true, done: 'NEXT_VERSION' });
    const next = await app.contentItem.findUniqueOrThrow({ where: { id: (r as { id: string }).id }, include: { claims: true, previous: true } });
    expect(next).toMatchObject({ status: 'DRAFT', version: 2, previousVersionId: id, createdBy: WRITER, lastEditedBy: WRITER, author: 'PERSON', title: expect.stringContaining('Jam buka'), revisionNote: null });
    expect(next.claims).toHaveLength(1);
    expect((await app.contentItem.findUniqueOrThrow({ where: { id }, include: { next: true } })).next?.id).toBe(next.id); // "Lihat v2"
    expect(await app.contentItem.findUnique({ where: { id }, select: { status: true, version: true } })).toEqual({ status: 'REVISI', version: 1 }); // history stays
    expect(await createNextContentVersion(app, who(WRITER, 'MARKETING'), marketing, id)).toEqual({ ok: false, error: 'HAS_NEXT' });
    // The database holds "one per row" and the shape of a version too.
    await expect(app.contentItem.create({ data: { scheduledOn: addDays(TODAY, 5), channel: 'INSTAGRAM', topic: 'LAYANAN_DEPOT', title: 'b', body: 'b', author: 'AGENT_TEMPLATE', version: 2, previousVersionId: id } })).rejects.toThrow();
    await expect(app.contentItem.create({ data: { scheduledOn: addDays(TODAY, 5), channel: 'INSTAGRAM', topic: 'LAYANAN_DEPOT', title: 'b', body: 'b', author: 'AGENT_TEMPLATE', version: 3 } })).rejects.toThrow();
    await expect(app.contentItem.delete({ where: { id } })).rejects.toThrow(); // a row with a next version cannot go
  });

  it('copies the video details of a post into its next version', async () => {
    const c = await approvedClaim();
    const id = randomUUID();
    await app.contentItem.create({
      data: { id, scheduledOn: addDays(TODAY, 5), channel: 'TIKTOK', format: 'VIDEO', topic: 'LAYANAN_DEPOT', title: 'Video', body: 'Buka pukul 07.00.', author: 'PERSON', createdBy: WRITER, lastEditedBy: WRITER, claims: { create: [{ claimId: c.id }] }, videoAsset: { create: { durationSec: 20, aspect: 'VERTICAL', shotList: 'Adegan 1', onScreenText: 'Teks' } } } as never,
    });
    await app.contentItem.update({ where: { id }, data: { status: 'PENDING', submittedAt: new Date(), submittedBy: EDITOR } });
    await requestContentRevision(app, who(BOSS), direksi, id, 'Ubah ya', '');
    const r = (await createNextContentVersion(app, who(WRITER, 'MARKETING'), marketing, id)) as { id: string };
    const asset = await app.videoAsset.findUniqueOrThrow({ where: { contentId: r.id } });
    expect(asset).toMatchObject({ durationSec: 20, shotList: 'Adegan 1' });
    expect(asset.trackingCode).not.toBe((await app.videoAsset.findUniqueOrThrow({ where: { contentId: id } })).trackingCode);
  });

  it('closes an ad variant as REVISI, keeps it closed, and makes its next version with the same words', async () => {
    const id = await pendingAd();
    expect(await requestVariantRevision(app, who(WRITER), direksi, id, 'Ubah ya', '')).toEqual({ ok: false, error: 'SAME_PERSON' });
    expect(await requestVariantRevision(app, who(BOSS), direksi, id, 'Ubah ya', 'claims')).toMatchObject({ ok: true, done: 'REVISION' });
    expect(await app.adVariant.findUnique({ where: { id } })).toMatchObject({ status: 'REVISI', revisionNote: 'Ubah ya', rejectRule: 'claims', decidedBy: BOSS, rejectNote: null });
    expect(await app.agentWorkLog.count({ where: { kind: 'AD_REVISION' } })).toBe(1);
    for (const status of ['APPROVED', 'LIVE', 'ENDED', 'REJECTED', 'PENDING']) await expect(app.adVariant.update({ where: { id }, data: { status, decidedBy: BOSS, decidedAt: new Date(), liveOn: TODAY, liveBy: BOSS, endedOn: TODAY, endedBy: BOSS, rejectNote: 'x', submittedAt: new Date(), submittedBy: EDITOR } as never }), status).rejects.toThrow();
    await expect(app.adVariant.update({ where: { id }, data: { headline: 'Lain' } })).rejects.toThrow(/keeps its words/);
    await expect(app.adVariant.update({ where: { id }, data: { revisionNote: 'Lain' } })).rejects.toThrow(/closed/);
    const r = (await createNextVariantVersion(app, who(WRITER, 'MARKETING'), marketing, id)) as { ok: true; id: string };
    expect(r.ok).toBe(true);
    const old = await app.adVariant.findUniqueOrThrow({ where: { id }, include: { claims: true, next: true } });
    const next = await app.adVariant.findUniqueOrThrow({ where: { id: r.id }, include: { claims: true } });
    expect(old.next?.id).toBe(r.id);
    expect(next).toMatchObject({ status: 'DRAFT', version: 2, previousVersionId: id, campaignId, headline: old.headline, primaryText: old.primaryText, createdBy: WRITER });
    expect(next.code).not.toBe(old.code);
    expect(next.claims).toHaveLength(1);
    expect(await createNextVariantVersion(app, who(WRITER, 'MARKETING'), marketing, id)).toEqual({ ok: false, error: 'HAS_NEXT' });
    // The same words are refused between live rows still, and allowed while the earlier row is REVISI.
    await expect(app.adVariant.create({ data: { campaignId, code: `a-${newRefCode()}`, headline: next.headline, primaryText: next.primaryText, cta: 'DAFTAR', destination: 'FORMULIR', planStart: START, planEnd: END, author: 'AGENT_TEMPLATE' } })).rejects.toThrow();
  });

  it('refuses a next ad version whose words a live variant already holds, says so when the campaign is full, and lets only one of two clicks win', async () => {
    const id = await pendingAd();
    await requestVariantRevision(app, who(BOSS), direksi, id, 'Ubah ya', '');
    const old = await app.adVariant.findUniqueOrThrow({ where: { id } });
    // Another variant took the same words while v1 was REVISI (the partial index allows it).
    await app.adVariant.create({ data: { campaignId, code: `a-${newRefCode()}`, headline: old.headline, primaryText: old.primaryText, cta: 'DAFTAR', destination: 'FORMULIR', planStart: START, planEnd: END, author: 'AGENT_TEMPLATE' } });
    expect(await createNextVariantVersion(app, who(WRITER, 'MARKETING'), marketing, id)).toEqual({ ok: false, error: 'DUPLICATE' });
    await app.adVariant.deleteMany({ where: { campaignId, status: 'DRAFT' } });
    // Two clicks at once: one v2, the other is told it exists.
    const both = await Promise.all([createNextVariantVersion(app, who(WRITER, 'MARKETING'), marketing, id), createNextVariantVersion(app, who(WRITER, 'MARKETING'), marketing, id)]);
    expect(both.filter((r) => r.ok)).toHaveLength(1);
    expect(both.find((r) => !r.ok)).toEqual({ ok: false, error: 'HAS_NEXT' });
    // The cap of 20 counts the REVISI row too.
    const id2 = await pendingAd();
    await requestVariantRevision(app, who(BOSS), direksi, id2, 'Ubah ya', '');
    const count = await app.adVariant.count({ where: { campaignId } });
    for (let i = count; i < 20; i++) await app.adVariant.create({ data: { campaignId, code: `a-${newRefCode()}`, headline: `Pengisi ${i}`, primaryText: 'Teks', cta: 'DAFTAR', destination: 'FORMULIR', planStart: START, planEnd: END, author: 'AGENT_TEMPLATE' } });
    expect(await createNextVariantVersion(app, who(WRITER, 'MARKETING'), marketing, id2)).toEqual({ ok: false, error: 'TOO_MANY' });
  });

  it('lets only one of two clicks on "Buat versi berikutnya" of a post win', async () => {
    const id = await pendingPost();
    await requestContentRevision(app, who(BOSS), direksi, id, 'Ubah ya', '');
    const both = await Promise.all([createNextContentVersion(app, who(WRITER, 'MARKETING'), marketing, id), createNextContentVersion(app, who(WRITER, 'MARKETING'), marketing, id)]);
    expect(both.filter((r) => r.ok)).toHaveLength(1);
    expect(both.find((r) => !r.ok)).toEqual({ ok: false, error: 'HAS_NEXT' });
  });

  it('refuses a REVISI ad that is live, ended or without its decision', async () => {
    const id = await pendingAd();
    const revise = (data: Record<string, unknown>) => app.adVariant.update({ where: { id }, data: { status: 'REVISI', decidedBy: BOSS, decidedAt: new Date(), revisionNote: 'Ubah', ...data } as never });
    await expect(revise({ decidedBy: EDITOR })).rejects.toThrow();
    await expect(revise({ liveOn: TODAY })).rejects.toThrow();
    await expect(revise({ revisionNote: null })).rejects.toThrow();
    await expect(revise({ rejectNote: 'x' })).rejects.toThrow();
    await revise({});
  });
});
