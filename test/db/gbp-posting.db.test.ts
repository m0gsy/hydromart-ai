import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { PrismaClient } from '@/generated/prisma/client';
import type { GbpClient } from '@/lib/gbp/client';
import { retryPublication } from '@/lib/gbp/admin';
import { STALE_MS, syncPosts } from '@/lib/gbp/sync';
import { describeDb, type FreshDatabase, freshDatabase } from './fresh-db';

// AI-20b on real Postgres, as the app's role: two runs at once post a queued publication exactly once
// (FOR UPDATE SKIP LOCKED), the item turns TAYANG only when every location is POSTED, and a withdrawn claim
// cancels the row. Google is a fake client. CI is the proof; rows take the DB clock for created_at.
const WRITER = randomUUID();
const EDITOR = randomUUID();
const BOSS = randomUUID();
const TODAY = '2026-12-10';
const NOW = new Date('2026-12-10T03:00:00.000Z');
const BODY = 'Depot buka pukul 07.00 setiap hari. Ingin jadi calon mitra Hydromart? Isi formulir di halaman /daftar-mitra.';
/** One clock anchored at a pinned time that still advances: the claim time, the sweep and the posted time agree. */
const clockFrom = (at: Date) => {
  const t0 = Date.now();
  return () => new Date(at.getTime() + Date.now() - t0);
};
const opts = { today: TODAY, ctaUrl: 'https://ai.example.test/daftar-mitra', now: NOW, clock: clockFrom(NOW) };

describeDb('AI-20b: posting to Google on real Postgres', () => {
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
      for (const table of ['gbp_publications', 'gbp_locations', 'content_claims', 'content_items', 'claims']) await tx.$executeRawUnsafe(`DELETE FROM ${table}`);
    });
  });

  const writer = { read: true, manage: false, stop: false, role: 'MARKETING' };
  const fakeGoogle = (waitMs = 0) => {
    const calls = { n: 0 };
    const client = { createLocalPost: vi.fn(async () => (calls.n++, await new Promise((r) => setTimeout(r, waitMs)), { ok: true, data: { name: `accounts/1/locations/2/localPosts/${calls.n}`, searchUrl: 'https://g.co/p/1' } })) } as unknown as GbpClient;
    return { client, calls };
  };
  // An approved item with its locations, reached through the real path (a DRAFT first, then lawful updates).
  async function approvedItem(places: number) {
    const draftClaim = await app.claim.create({ data: { text: 'Depot buka setiap hari pukul 07.00.', category: 'PRODUK', sourceKind: 'DOKUMEN', sourceRef: 'SOP depot versi 2026-11', validFrom: '2026-12-01', createdBy: WRITER } });
    const claim = await app.claim.update({ where: { id: draftClaim.id }, data: { status: 'APPROVED', approvedBy: BOSS, approvedAt: new Date() } });
    const item = await app.contentItem.create({ data: { scheduledOn: '2026-12-09', channel: 'GOOGLE_BUSINESS', topic: 'LAYANAN_DEPOT', title: 'Jam buka', body: BODY, author: 'AGENT_TEMPLATE', claims: { create: [{ claimId: claim.id }] } } as never });
    await app.contentItem.update({ where: { id: item.id }, data: { status: 'PENDING', submittedAt: new Date(), submittedBy: EDITOR } as never });
    await app.contentItem.update({ where: { id: item.id }, data: { status: 'APPROVED', decidedBy: BOSS, decidedAt: new Date() } as never });
    const pubs = [];
    for (let i = 0; i < places; i++) {
      const loc = await app.gbpLocation.create({ data: { googleName: `locations/${randomUUID().slice(0, 8)}`, title: `Depot ${i}`, verified: true, active: true } });
      pubs.push(await app.gbpPublication.create({ data: { contentItemId: item.id, locationId: loc.id } }));
    }
    return { item, claim, pubs };
  }

  it('posts a queued publication once under two parallel runs, and the item goes TAYANG', async () => {
    const { item, pubs } = await approvedItem(1);
    const { client, calls } = fakeGoogle(300); // both runs reach the row while it is claimed
    const [a, b] = await Promise.all([syncPosts(app, client, opts), syncPosts(app, client, opts)]);
    expect(calls.n).toBe(1);
    expect(a.posted + b.posted).toBe(1);
    // Intent first: the loser either waits on the short claim lock (skipped) or finds the row already POSTING (nothing
    // to do), so the invariant is one Google call and one post, not a skip count.
    expect(a.skipped + b.skipped).toBeLessThanOrEqual(1);
    expect(a.ambiguous + b.ambiguous).toBe(0); // no row went through AMBIGUOUS
    expect(await app.gbpPublication.findUniqueOrThrow({ where: { id: pubs[0]!.id } })).toMatchObject({ status: 'POSTED', attempts: 1, searchUrl: 'https://g.co/p/1' });
    expect(await app.contentItem.findUniqueOrThrow({ where: { id: item.id } })).toMatchObject({ status: 'TAYANG', tayangOn: TODAY, tayangUrl: 'https://g.co/p/1' });
  });

  it('keeps the item APPROVED until every location is posted', async () => {
    const { item, pubs } = await approvedItem(2);
    await app.gbpPublication.update({ where: { id: pubs[1]!.id }, data: { status: 'FAILED', errorCode: 'UNAVAILABLE' } });
    await syncPosts(app, fakeGoogle().client, opts);
    expect((await app.contentItem.findUniqueOrThrow({ where: { id: item.id } })).status).toBe('APPROVED');
  });

  it('cancels with CLAIM_CHANGED when the claim was withdrawn after approval, without calling Google', async () => {
    const { claim, pubs } = await approvedItem(1);
    await app.claim.update({ where: { id: claim.id }, data: { status: 'WITHDRAWN', withdrawnBy: BOSS, withdrawnAt: new Date(), withdrawReason: 'Salah' } });
    const { client, calls } = fakeGoogle();
    expect(await syncPosts(app, client, opts)).toMatchObject({ cancelled: 1, posted: 0 });
    expect(calls.n).toBe(0);
    expect(await app.gbpPublication.findUniqueOrThrow({ where: { id: pubs[0]!.id } })).toMatchObject({ status: 'CANCELLED', errorCode: 'CLAIM_CHANGED' });
  });

  it('leaves a publication of an inactive location alone', async () => {
    const { pubs } = await approvedItem(1);
    await app.gbpLocation.update({ where: { id: pubs[0]!.locationId }, data: { active: false } });
    const { client, calls } = fakeGoogle();
    await syncPosts(app, client, opts);
    expect(calls.n).toBe(0);
    expect((await app.gbpPublication.findUniqueOrThrow({ where: { id: pubs[0]!.id } })).status).toBe('QUEUED');
  });

  it('a crash after the claim leaves the row POSTING, not re-sent, and AMBIGUOUS after 15 minutes', async () => {
    const { pubs } = await approvedItem(1);
    await app.gbpPublication.update({ where: { id: pubs[0]!.id }, data: { status: 'POSTING', attempts: 1, startedAt: NOW } });
    const { client, calls } = fakeGoogle();
    await syncPosts(app, client, { ...opts, clock: clockFrom(new Date(NOW.getTime() + STALE_MS - 1000)) });
    expect((await app.gbpPublication.findUniqueOrThrow({ where: { id: pubs[0]!.id } })).status).toBe('POSTING');
    expect(await syncPosts(app, client, { ...opts, clock: clockFrom(new Date(NOW.getTime() + STALE_MS + 1000)) })).toMatchObject({ ambiguous: 1, posted: 0 });
    expect(await app.gbpPublication.findUniqueOrThrow({ where: { id: pubs[0]!.id } })).toMatchObject({ status: 'FAILED', errorCode: 'AMBIGUOUS' });
    expect(calls.n).toBe(0);
  });

  it('re-queues an AMBIGUOUS post only with the confirmation, a definite failure without', async () => {
    const { pubs } = await approvedItem(2);
    const [amb, hard] = pubs;
    await app.gbpPublication.update({ where: { id: amb!.id }, data: { status: 'FAILED', errorCode: 'AMBIGUOUS', attempts: 1 } });
    await app.gbpPublication.update({ where: { id: hard!.id }, data: { status: 'FAILED', errorCode: 'PERMISSION_DENIED', attempts: 1 } });
    const itemId = amb!.contentItemId;
    expect(await retryPublication(app, writer, itemId, amb!.id)).toEqual({ ok: false, error: 'NEED_CHECK' });
    expect(await retryPublication(app, writer, itemId, hard!.id)).toMatchObject({ ok: true, done: 'RETRIED' });
    expect((await app.gbpPublication.findUniqueOrThrow({ where: { id: amb!.id } })).status).toBe('FAILED');
    expect(await retryPublication(app, writer, itemId, amb!.id, true)).toMatchObject({ ok: true, done: 'RETRIED' });
    expect(await app.gbpPublication.findUniqueOrThrow({ where: { id: amb!.id } })).toMatchObject({ status: 'QUEUED', attempts: 0, errorCode: null });
  });

  describe('an answer that comes back after the sweep', () => {
    // Google answers only after the row was swept to AMBIGUOUS (and maybe re-queued by a person).
    const lateClient = (id: string, itemId: string, answer: object, requeue = false) =>
      ({
        createLocalPost: vi.fn(async () => {
          await app.gbpPublication.update({ where: { id }, data: { status: 'FAILED', errorCode: 'AMBIGUOUS' } });
          if (requeue) await retryPublication(app, writer, itemId, id, true);
          return answer;
        }),
      }) as unknown as GbpClient;
    const good = { ok: true, data: { name: 'accounts/1/locations/2/localPosts/7', searchUrl: 'https://g.co/p/7' } };

    it('a 2xx resolves the AMBIGUOUS row to POSTED and the item to TAYANG', async () => {
      const { item, pubs } = await approvedItem(1);
      expect(await syncPosts(app, lateClient(pubs[0]!.id, item.id, good), opts)).toMatchObject({ posted: 1, late: 0 });
      expect(await app.gbpPublication.findUniqueOrThrow({ where: { id: pubs[0]!.id } })).toMatchObject({ status: 'POSTED', errorCode: null, googlePostName: 'accounts/1/locations/2/localPosts/7' });
      expect((await app.contentItem.findUniqueOrThrow({ where: { id: item.id } })).status).toBe('TAYANG');
    });

    it('after Coba lagi re-queued it, the old answer writes nothing: late, still QUEUED, no TAYANG', async () => {
      const { item, pubs } = await approvedItem(1);
      expect(await syncPosts(app, lateClient(pubs[0]!.id, item.id, good, true), opts)).toMatchObject({ late: 1, posted: 0 });
      expect(await app.gbpPublication.findUniqueOrThrow({ where: { id: pubs[0]!.id } })).toMatchObject({ status: 'QUEUED', attempts: 0, startedAt: null });
      expect((await app.contentItem.findUniqueOrThrow({ where: { id: item.id } })).status).toBe('APPROVED');
    });

    it('a late 429 leaves the row AMBIGUOUS', async () => {
      const { item, pubs } = await approvedItem(1);
      const r = await syncPosts(app, lateClient(pubs[0]!.id, item.id, { ok: false, permanent: false, status: 429, code: 'RESOURCE_EXHAUSTED' }), opts);
      expect(r).toMatchObject({ late: 1, retry: 0 });
      expect(await app.gbpPublication.findUniqueOrThrow({ where: { id: pubs[0]!.id } })).toMatchObject({ status: 'FAILED', errorCode: 'AMBIGUOUS' });
    });
  });
});
