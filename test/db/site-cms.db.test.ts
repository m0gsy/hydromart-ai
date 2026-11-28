import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';

import type { PrismaClient } from '@/generated/prisma/client';
import { siteVersionToken } from '@/lib/site/rules';
import { decideVersion, publishVersion, retireVersion, saveVersion, startVersion, submitVersion } from '@/lib/site/service';
import { describeDb, type FreshDatabase, freshDatabase } from './fresh-db';

// AI-15 PR-S2 on real Postgres: the CMS service against the S1 triggers. A figure key resolves to the claim of the
// submit day and its citation row exists before the status moves; two people approve; the previous LIVE version is
// retired in the same transaction as the new one goes live; legal clearance holds LIVE. CI is the proof.
const WRITER = { sub: randomUUID(), role: 'MARKETING' };
const BOSS = { sub: randomUUID(), role: 'DIREKTUR' };
const marketing = { read: true, manage: false, stop: false, role: 'MARKETING' };
const direksi = { read: true, manage: true, stop: true, role: 'DIREKTUR' };
const NOW = new Date('2026-12-10T03:00:00Z');

describeDb('AI-15 S2: the site CMS service on real Postgres', () => {
  let db: FreshDatabase;
  let app: PrismaClient;
  let draftId: string;
  beforeAll(async () => {
    db = await freshDatabase();
    app = db.app;
  }, 180_000);
  afterAll(async () => db?.drop());
  beforeEach(async () => {
    await db.superuser.$transaction(async (tx) => {
      await tx.$executeRawUnsafe('SET LOCAL session_replication_role = replica');
      for (const table of ['site_version_claims', 'legal_review_items', 'legal_reviews', 'content_claims', 'claim_events', 'claims']) await tx.$executeRawUnsafe(`DELETE FROM ${table}`);
      await tx.$executeRawUnsafe(`DELETE FROM site_page_versions WHERE page_id = (SELECT id FROM site_pages WHERE slug = 'peluang')`);
      await tx.$executeRawUnsafe('SET LOCAL session_replication_role = DEFAULT');
    });
    const page = await app.sitePage.findUniqueOrThrow({ where: { slug: 'peluang' } });
    draftId = (await app.sitePageVersion.create({ data: { pageId: page.id, number: 1, title: 'Peluang', metaTitle: 'Peluang', metaDescription: 'Paket.', blocks: [{ type: 'PARAGRAPH', text: 'x' }], createdBy: WRITER.sub } })).id;
  });

  const claim = async (over: Record<string, unknown> = {}) => {
    const c = await app.claim.create({ data: { id: randomUUID(), text: 'Depot buka setiap hari.', category: 'PRODUK', sourceKind: 'DOKUMEN', sourceRef: 'SOP', validFrom: '2026-01-01', createdBy: WRITER.sub, ...over } as never });
    return app.claim.update({ where: { id: c.id }, data: { status: 'APPROVED', approvedBy: BOSS.sub, approvedAt: new Date() } });
  };
  const save = (blocks: unknown[]) => saveVersion(app, WRITER, marketing, draftId, { title: 'Peluang dan paket', metaTitle: 'Peluang', metaDescription: 'Paket kemitraan.', blocks });
  const approve = async () => {
    const v = await app.sitePageVersion.findUniqueOrThrow({ where: { id: draftId }, include: { claims: { include: { claim: true } } } });
    return decideVersion(app, BOSS, direksi, draftId, 'APPROVED', '', siteVersionToken(v as never, v.claims.map((c) => c.claim)), NOW);
  };

  it('submits with its citations (a figure key resolved to the claim of the day), approves by a second person and goes live', async () => {
    const plain = await claim();
    const figure = await claim({ category: 'KEMITRAAN', sourceKind: 'ASUMSI_HQ', text: 'Asumsi HQ: pelatihan awal untuk mitra.', figureKey: 'paket.owner.modal' });
    await save([{ type: 'PARAGRAPH', text: 'Paket untuk calon mitra.' }, { type: 'CLAIM', claimId: plain.id }, { type: 'FIGURE', figureKey: 'paket.owner.modal' }]);
    expect(await submitVersion(app, WRITER, marketing, draftId, NOW)).toMatchObject({ ok: true, done: 'SUBMITTED' });
    expect((await app.siteVersionClaim.findMany({ where: { versionId: draftId } })).map((c) => c.claimId).sort()).toEqual([plain.id, figure.id].sort());
    expect(await approve()).toMatchObject({ ok: true });
    // The figure claim is legal-required and has no clearance: the service refuses before the trigger would.
    expect(await publishVersion(app, BOSS, direksi, draftId, NOW)).toEqual({ ok: false, error: 'NOT_CLEARED' });
    const review = await app.legalReview.create({ data: { reviewerName: 'Dr. Contoh', docRef: 'Opini 12/2026', reviewedOn: '2026-12-01', scopeNote: 'Klaim kemitraan', recordedBy: BOSS.sub } });
    await app.legalReviewItem.create({ data: { reviewId: review.id, claimId: figure.id, outcome: 'CLEARED' } });
    expect(await publishVersion(app, BOSS, direksi, draftId, NOW)).toMatchObject({ ok: true, done: 'LIVE' });
    expect((await app.sitePageVersion.findUniqueOrThrow({ where: { id: draftId } })).status).toBe('LIVE');
  });

  it('refuses a figure key with no claim, and the writer approving their own page', async () => {
    await save([{ type: 'FIGURE', figureKey: 'paket.owner.bep' }]);
    expect(await submitVersion(app, WRITER, marketing, draftId, NOW)).toEqual({ ok: false, error: 'FIGURE_UNRESOLVED' });
    expect((await app.sitePageVersion.findUniqueOrThrow({ where: { id: draftId } })).status).toBe('DRAFT');
    const c = await claim();
    await save([{ type: 'CLAIM', claimId: c.id }]);
    await submitVersion(app, WRITER, marketing, draftId, NOW);
    const v = await app.sitePageVersion.findUniqueOrThrow({ where: { id: draftId }, include: { claims: { include: { claim: true } } } });
    expect(await decideVersion(app, WRITER, { ...direksi, role: 'MARKETING' }, draftId, 'APPROVED', '', siteVersionToken(v as never, v.claims.map((x) => x.claim)), NOW)).toEqual({ ok: false, error: 'SAME_PERSON' });
  });

  it('holds one unfinished version per page in the database, while a LIVE page may have one next draft', async () => {
    const page = await app.sitePage.findUniqueOrThrow({ where: { slug: 'peluang' } });
    const second = (over: Record<string, unknown> = {}) => app.sitePageVersion.create({ data: { pageId: page.id, number: 2, title: 'Peluang', metaTitle: 'Peluang', metaDescription: 'Paket.', blocks: [{ type: 'PARAGRAPH', text: 'x' }], createdBy: WRITER.sub, ...over } as never });
    await expect(second()).rejects.toThrow(/one_open|Unique constraint/); // a second DRAFT beside the first
    expect(await startVersion(app, WRITER, marketing, 'peluang')).toEqual({ ok: false, error: 'OPEN_VERSION' });
    const c = await claim();
    await save([{ type: 'CLAIM', claimId: c.id }]);
    await submitVersion(app, WRITER, marketing, draftId, NOW);
    await approve();
    await publishVersion(app, BOSS, direksi, draftId, NOW);
    await second(); // LIVE is not unfinished
  });

  it('retires the previous LIVE version in the same transaction as the next one goes live, then retires with a reason', async () => {
    const c = await claim();
    await save([{ type: 'CLAIM', claimId: c.id }]);
    await submitVersion(app, WRITER, marketing, draftId, NOW);
    await approve();
    await publishVersion(app, BOSS, direksi, draftId, NOW);
    expect(await startVersion(app, WRITER, marketing, 'peluang')).toMatchObject({ ok: true, done: 'CREATED' });
    const next = (await app.sitePageVersion.findFirstOrThrow({ where: { number: 2, page: { slug: 'peluang' } } })).id;
    expect(await saveVersion(app, WRITER, marketing, next, { title: 'Peluang baru', metaTitle: 'Peluang', metaDescription: 'Paket.', blocks: [{ type: 'CLAIM', claimId: c.id }] })).toMatchObject({ ok: true });
    await submitVersion(app, WRITER, marketing, next, NOW);
    const v = await app.sitePageVersion.findUniqueOrThrow({ where: { id: next }, include: { claims: { include: { claim: true } } } });
    await decideVersion(app, BOSS, direksi, next, 'APPROVED', '', siteVersionToken(v as never, v.claims.map((x) => x.claim)), NOW);
    expect(await publishVersion(app, BOSS, direksi, next, NOW)).toMatchObject({ ok: true });
    expect((await app.sitePageVersion.findMany({ where: { page: { slug: 'peluang' } }, orderBy: { number: 'asc' } })).map((x) => [x.number, x.status])).toEqual([[1, 'RETIRED'], [2, 'LIVE']]);
    expect(await retireVersion(app, BOSS, direksi, next, 'Salah ketik.', NOW)).toMatchObject({ ok: true, done: 'RETIRED' });
    expect((await app.sitePageVersion.findUniqueOrThrow({ where: { id: next } })).retiredNote).toBe('Salah ketik.');
  });
});
