import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';

import type { PrismaClient } from '@/generated/prisma/client';
import { markTayang } from '@/lib/content/service';
import { describeDb, type FreshDatabase, freshDatabase } from './fresh-db';

// AI-18 on real Postgres, as the app's role: video_assets' shape and its generated tracking code, the three holds
// (video_needs_asset, video_assets_locked, video_tayang_cleared). Every PENDING/APPROVED/TAYANG row is reached through
// the real path (insert a DRAFT, then update). All days are fixed strings, so nothing here depends on the clock. CI is the proof.
const WRITER = randomUUID();
const EDITOR = randomUUID();
const BOSS = randomUUID();
const DAY = '2026-12-10';

describeDb('AI-18: video on real Postgres', () => {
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
      for (const table of ['video_assets', 'content_claims', 'content_items', 'claim_events', 'legal_review_items', 'legal_reviews', 'claims']) await tx.$executeRawUnsafe(`DELETE FROM ${table}`);
    });
  });

  const asset = (over: Record<string, unknown> = {}) => ({ durationSec: 30, aspect: 'VERTICAL', shotList: 'Adegan 1: depot dari luar.', onScreenText: 'Hydromart', ...over });
  const approvedClaim = async (over: Record<string, unknown> = {}) => {
    const c = await app.claim.create({
      data: { id: randomUUID(), text: 'Depot buka setiap hari pukul 07.00.', category: 'PRODUK', sourceKind: 'DOKUMEN', sourceRef: 'SOP depot', validFrom: '2026-12-01', createdBy: WRITER, ...over } as never,
    });
    return app.claim.update({ where: { id: c.id }, data: { status: 'APPROVED', approvedBy: BOSS, approvedAt: new Date() } });
  };
  /** A VIDEO draft with its asset and citations. */
  const video = async (claimIds: string[], over: Record<string, unknown> = {}, withAsset = true) => {
    const id = randomUUID();
    await app.contentItem.create({
      data: {
        id,
        scheduledOn: DAY,
        channel: 'TIKTOK',
        format: 'VIDEO',
        topic: 'LAYANAN_DEPOT',
        title: 'Video depot',
        body: 'Depot buka pukul 07.00.',
        author: 'AGENT_TEMPLATE',
        ...over,
        claims: { create: claimIds.map((claimId) => ({ claimId })) },
        ...(withAsset ? { videoAsset: { create: asset() } } : {}),
      } as never,
    });
    return id;
  };
  const setStatus = (id: string, data: Record<string, unknown>) => app.contentItem.update({ where: { id }, data: data as never });
  const submit = (id: string) => setStatus(id, { status: 'PENDING', submittedAt: new Date(), submittedBy: EDITOR });
  const approve = (id: string) => setStatus(id, { status: 'APPROVED', decidedBy: BOSS, decidedAt: new Date() });
  const tayang = (id: string, url: string | null = 'https://www.tiktok.com/@hydromart/video/1') => setStatus(id, { status: 'TAYANG', tayangOn: DAY, tayangUrl: url });
  const clear = async (claimId: string) => {
    const review = await app.legalReview.create({ data: { reviewerName: 'Dr. Contoh', docRef: `Opini ${randomUUID().slice(0, 6)}`, reviewedOn: '2026-12-01', scopeNote: 'Video', recordedBy: BOSS } });
    await app.legalReviewItem.create({ data: { reviewId: review.id, claimId, outcome: 'CLEARED' } });
  };

  it('generates the tracking code on insert, v- and six characters, one per video', async () => {
    const c = await approvedClaim();
    const a = await video([c.id]);
    const b = await video([c.id]);
    const rows = await app.videoAsset.findMany({ where: { contentId: { in: [a, b] } } });
    expect(rows).toHaveLength(2);
    for (const r of rows) expect(r.trackingCode).toMatch(/^v-[a-z0-9]{6}$/);
    expect(rows[0]!.trackingCode).not.toBe(rows[1]!.trackingCode);
  });

  it('holds the shape: duration 5 to 600, a shot list, no web address, handle or 7-digit run', async () => {
    const c = await approvedClaim();
    const id = await video([c.id], {}, false);
    const add = (over: Record<string, unknown>) => app.videoAsset.create({ data: { contentId: id, ...asset(over) } as never });
    await expect(add({ durationSec: 4 })).rejects.toThrow();
    await expect(add({ durationSec: 601 })).rejects.toThrow();
    await expect(add({ shotList: '' })).rejects.toThrow();
    await expect(add({ shotList: 'Lihat https://contoh.id' })).rejects.toThrow();
    await expect(add({ onScreenText: 'ikuti @hydromart' })).rejects.toThrow();
    await expect(add({ onScreenText: 'hubungi 08123456789' })).rejects.toThrow();
    await add({});
    expect(await app.videoAsset.count()).toBe(1);
  });

  it('refuses a video with no asset at PENDING, and lets it through once the asset exists', async () => {
    const c = await approvedClaim();
    const id = await video([c.id], {}, false);
    await expect(submit(id)).rejects.toThrow(/video details/);
    await app.videoAsset.create({ data: { contentId: id, ...asset() } as never });
    expect((await submit(id)).status).toBe('PENDING');
  });

  it('fixes the format and the video details once the post is submitted', async () => {
    const c = await approvedClaim();
    const id = await video([c.id]);
    await app.videoAsset.update({ where: { contentId: id }, data: { shotList: 'Adegan 1: dalam depot.' } }); // a draft is editable
    await submit(id);
    await expect(app.videoAsset.update({ where: { contentId: id }, data: { shotList: 'Adegan 1: lain.' } })).rejects.toThrow(/cannot change/);
    await expect(app.videoAsset.update({ where: { contentId: id }, data: { durationSec: 45 } })).rejects.toThrow(/cannot change/);
    await expect(app.videoAsset.delete({ where: { contentId: id } })).rejects.toThrow(/cannot change/);
    await expect(setStatus(id, { format: 'POSTINGAN' })).rejects.toThrow(/format/);
  });

  it('refuses a post made VIDEO after its submission, so the asset hold cannot be walked round', async () => {
    const c = await approvedClaim();
    const id = await video([c.id], { format: 'POSTINGAN' }, false);
    await submit(id);
    await expect(setStatus(id, { format: 'VIDEO' })).rejects.toThrow(/format/);
  });

  it('refuses TAYANG without a public address, and for a legal-required claim without a clearance', async () => {
    const plain = await approvedClaim();
    const kemitraan = await approvedClaim({ category: 'KEMITRAAN', text: 'Kemitraan dibuka untuk calon mitra baru.' });
    const id = await video([plain.id, kemitraan.id]);
    await submit(id);
    await approve(id);
    await expect(tayang(id, null)).rejects.toThrow(/public address/);
    await expect(tayang(id)).rejects.toThrow(/legal clearance/);
    await clear(kemitraan.id);
    expect((await tayang(id)).status).toBe('TAYANG');
  });

  const fact = (figureKey: string, text: string) => approvedClaim({ category: 'LAINNYA', sourceRef: 'Dokumen resmi', text, figureKey });
  const approvedVideo = async (claimIds: string[]) => {
    const id = await video(claimIds);
    await submit(id);
    await approve(id);
    return id;
  };

  it('company facts: a video citing the STPW or the address goes TAYANG without a clearance; another figure, and a company key on an old-shape row, still need one', async () => {
    const stpw = await fact('perusahaan.stpw', 'STPW nomor 123/2026.');
    const alamat = await fact('perusahaan.alamat', 'Alamat terdaftar: Jl. Contoh 1, Bogor.');
    expect((await tayang(await approvedVideo([stpw.id, alamat.id]))).status).toBe('TAYANG');
    const money = await approvedClaim({ category: 'KEMITRAAN', sourceKind: 'ASUMSI_HQ', text: 'Asumsi HQ: pelatihan awal untuk mitra.', figureKey: 'paket.owner.modal' });
    await expect(tayang(await approvedVideo([money.id]))).rejects.toThrow(/legal clearance/);
  });

  it('company facts are identified by shape in the video hold too', async () => {
    const old = await approvedClaim({ category: 'HARGA', sourceKind: 'ASUMSI_HQ', text: 'Asumsi HQ: harga STPW.', figureKey: 'perusahaan.stpw' });
    await expect(tayang(await approvedVideo([old.id]))).rejects.toThrow(/legal clearance/);
  });

  it('the service (markTayang) applies the same line as the trigger', async () => {
    process.env.VIDEO_ENABLED = 'true';
    const access = { read: true, manage: false, stop: false, role: 'MARKETING' };
    const url = 'https://www.tiktok.com/@hydromart/video/1';
    const stpw = await fact('perusahaan.stpw', 'STPW nomor 123/2026.');
    expect(await markTayang(app, access, await approvedVideo([stpw.id]), DAY, url)).toMatchObject({ ok: true, done: 'TAYANG' });
    const money = await approvedClaim({ category: 'KEMITRAAN', sourceKind: 'ASUMSI_HQ', text: 'Asumsi HQ: pelatihan awal untuk mitra.', figureKey: 'paket.owner.modal' });
    expect(await markTayang(app, access, await approvedVideo([money.id]), DAY, url)).toEqual({ ok: false, error: 'NOT_CLEARED' });
    const old = await approvedClaim({ category: 'HARGA', sourceKind: 'ASUMSI_HQ', text: 'Asumsi HQ: harga STPW.', figureKey: 'perusahaan.npwp.lama' });
    expect(await markTayang(app, access, await approvedVideo([old.id]), DAY, url)).toEqual({ ok: false, error: 'NOT_CLEARED' });
    delete process.env.VIDEO_ENABLED;
  });

  it('needs no clearance for a video that cites only claims with no legal requirement', async () => {
    const plain = await approvedClaim();
    const id = await video([plain.id]);
    await submit(id);
    await approve(id);
    expect((await tayang(id)).status).toBe('TAYANG');
  });

  it('keeps the rule to VIDEO: an ordinary post citing the same claim still goes TAYANG (follow-up: apply it to every format)', async () => {
    const kemitraan = await approvedClaim({ category: 'KEMITRAAN', text: 'Kemitraan dibuka untuk calon mitra baru.' });
    const id = await video([kemitraan.id], { format: 'POSTINGAN', channel: 'INSTAGRAM' }, false);
    await submit(id);
    await approve(id);
    expect((await tayang(id, null)).status).toBe('TAYANG');
  });
});
