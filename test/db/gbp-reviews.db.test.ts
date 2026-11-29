import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';

import type { PrismaClient } from '@/generated/prisma/client';
import type { GbpClient, GbpReviewInfo } from '@/lib/gbp/client';
import { decideReply, EDITED_ON_GOOGLE, editReply, postReplies, retryReply, sha, STALE_MS, submitReply } from '@/lib/gbp/replies';
import { replyTemplate, reviewVersion } from '@/lib/gbp/reply';
import { retainReviews, syncReviews } from '@/lib/gbp/reviews';
import { locationStats } from '@/lib/gbp/stats';
import { describeDb, type FreshDatabase, freshDatabase } from './fresh-db';

// AI-20c on real Postgres, as the app's role: the review walk and its drafts, the second-person approval through
// the real service, one Google call for a reply under two parallel runs, a posted reply edited back to DRAFT, the
// stats SQL and the retention SQL. Google is a fake client. CI is the proof; rows take the DB clock for created_at,
// so every time compared here is one this test wrote.
const WRITER = randomUUID();
const BOSS = randomUUID();
const NOW = new Date('2026-12-10T03:00:00.000Z');
const TODAY = '2026-12-10';
/** One clock anchored at NOW that still advances; `jump` moves it ahead (the sweep and the claim time must agree). */
const clockFrom = (at: Date) => {
  const t0 = Date.now();
  let jump = 0;
  return Object.assign(() => new Date(at.getTime() + Date.now() - t0 + jump), { advance: (ms: number) => void (jump += ms) });
};
const reply404 = { hasReply: false } as const;
const write = { read: true, manage: false, stop: false, role: 'MARKETING' };
const manage = { read: true, manage: true, stop: false, role: 'DIREKTUR' };

describeDb('AI-20c: reviews and replies on real Postgres', () => {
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
      for (const table of ['gbp_replies', 'gbp_reviews', 'gbp_locations', 'hd_events', 'agent_work_logs']) await tx.$executeRawUnsafe(`DELETE FROM ${table}`);
    });
  });

  const location = () => app.gbpLocation.create({ data: { googleName: `locations/${randomUUID().slice(0, 8)}`, title: 'Depot A', verified: true, active: true } });
  const info = (n: string, over: Partial<GbpReviewInfo> = {}): GbpReviewInfo => ({ name: `accounts/1/locations/2/reviews/${n}`, rating: 5, comment: 'Mantap', createTime: '2026-12-09T01:00:00Z', updateTime: '2026-12-09T01:00:00Z', hasReply: false, ...over });
  const walk = (list: GbpReviewInfo[]) => ({ listReviews: vi.fn(async () => ({ ok: true, data: { reviews: list } })) }) as unknown as GbpClient;
  const sync = (client: GbpClient) => syncReviews(app, client, { now: NOW, today: TODAY, llm: null });

  /** A review with an APPROVED reply, reached through the real service. */
  async function approved() {
    await location();
    await sync(walk([info('a', { rating: 2 })]));
    const reply = (await app.gbpReply.findFirstOrThrow())!;
    await submitReply(app, { sub: WRITER, role: 'MARKETING' }, write, reply.id);
    const row = await app.gbpReply.findUniqueOrThrow({ where: { id: reply.id }, include: { review: true } });
    const done = await decideReply(app, { sub: BOSS, role: 'DIREKTUR' }, manage, reply.id, 'APPROVED', reviewVersion(row.review.comment, row.review.googleUpdatedAt), NOW);
    expect(done).toMatchObject({ ok: true });
    return reply.id;
  }

  it('drafts the template for a new review once (a second walk adds nothing), nothing for one answered on Google, and one staff notice a day for 1-2 stars', async () => {
    await location();
    const list = [info('a', { rating: 1 }), info('b', { rating: 4, hasReply: true })];
    expect(await sync(walk(list))).toMatchObject({ created: 2, drafts: 1, notices: 1 });
    expect(await app.gbpReply.findMany()).toMatchObject([{ body: replyTemplate(1), author: 'AGENT_TEMPLATE', status: 'DRAFT' }]);
    expect(await sync(walk(list))).toMatchObject({ created: 0, drafts: 0, notices: 0 });
    expect(await app.hdEvent.count({ where: { event: 'ai.agent_notice' } })).toBe(1);
  });

  it('an approved reply is final for its approver, and a changed review sends the reply back to DRAFT', async () => {
    const id = await approved();
    expect(await decideReply(app, { sub: WRITER, role: 'DIREKTUR' }, manage, id, 'REJECTED', '')).toEqual({ ok: false, error: 'WRONG_STATE' });
    expect(await app.gbpReply.findUniqueOrThrow({ where: { id } })).toMatchObject({ status: 'APPROVED', decidedBy: BOSS, submittedBy: WRITER });
    expect(await sync(walk([info('a', { rating: 2, comment: 'Berubah total', updateTime: '2026-12-09T05:00:00Z' })]))).toMatchObject({ changed: 1 });
    expect(await app.gbpReply.findUniqueOrThrow({ where: { id } })).toMatchObject({ status: 'DRAFT', decidedBy: null });
  });

  it('posts an approved reply to Google once under two parallel runs, then an edit of the posted reply is a new approval', async () => {
    const id = await approved();
    const putReply = vi.fn(async () => (await new Promise((r) => setTimeout(r, 300)), { ok: true, data: null }));
    const client = { getReview: vi.fn(async () => ({ ok: true, data: reply404 })), putReply } as unknown as GbpClient;
    const clock = clockFrom(NOW);
    const [a, b] = await Promise.all([postReplies(app, client, { clock }), postReplies(app, client, { clock })]);
    expect(a.ambiguous + b.ambiguous).toBe(0); // no row went through AMBIGUOUS
    expect(putReply).toHaveBeenCalledTimes(1);
    expect(a.posted + b.posted).toBe(1);
    expect(await app.gbpReply.findUniqueOrThrow({ where: { id } })).toMatchObject({ status: 'POSTED', attempts: 1, postedAt: expect.any(Date), firstPostedAt: expect.any(Date) });
    expect(await editReply(app, { sub: WRITER, role: 'MARKETING' }, write, id, 'Terima kasih atas ulasan Anda.')).toMatchObject({ ok: true });
    expect(await app.gbpReply.findUniqueOrThrow({ where: { id } })).toMatchObject({ status: 'DRAFT', decidedBy: null, postedAt: null, firstPostedAt: expect.any(Date), author: 'PERSON' });
  });

  it('an edited reply replaces ours on Google only while the text there is still what we sent; an owner edit holds it back', async () => {
    const id = await approved();
    const ok = { getReview: vi.fn(async () => ({ ok: true, data: reply404 })), putReply: vi.fn(async () => ({ ok: true, data: null })) } as unknown as GbpClient;
    await postReplies(app, ok, { clock: clockFrom(NOW) });
    const first = await app.gbpReply.findUniqueOrThrow({ where: { id } });
    expect(first.lastPostedSha256).toBe(sha(first.body));
    // A new approval of an edit (the real path: edit, submit by one person, approve by another).
    await editReply(app, { sub: WRITER, role: 'MARKETING' }, write, id, 'Terima kasih banyak atas ulasan Anda.');
    await submitReply(app, { sub: randomUUID(), role: 'MARKETING' }, write, id);
    const row = await app.gbpReply.findUniqueOrThrow({ where: { id }, include: { review: true } });
    await decideReply(app, { sub: BOSS, role: 'DIREKTUR' }, manage, id, 'APPROVED', reviewVersion(row.review.comment, row.review.googleUpdatedAt), NOW);
    const changed = { getReview: vi.fn(async () => ({ ok: true, data: { hasReply: true, replyComment: 'Diubah pemilik di Google.' } })), putReply: vi.fn() } as unknown as GbpClient;
    expect(await postReplies(app, changed, { clock: clockFrom(NOW) })).toMatchObject({ failed: 1, posted: 0 });
    expect(changed.putReply).not.toHaveBeenCalled();
    expect(await app.gbpReply.findUniqueOrThrow({ where: { id } })).toMatchObject({ status: 'FAILED', attempts: 0, errorCode: EDITED_ON_GOOGLE });
    expect(await retryReply(app, write, id, false, changed)).toEqual({ ok: false, error: 'NEED_READ' });
    expect(await retryReply(app, write, id, true, changed)).toMatchObject({ ok: true });
    expect(await app.gbpReply.findUniqueOrThrow({ where: { id } })).toMatchObject({ status: 'APPROVED', lastPostedSha256: sha('Diubah pemilik di Google.') });
    const same = { getReview: vi.fn(async () => ({ ok: true, data: { hasReply: true, replyComment: 'Diubah pemilik di Google.' } })), putReply: vi.fn(async () => ({ ok: true, data: null })) } as unknown as GbpClient;
    expect((await postReplies(app, same, { clock: clockFrom(NOW) })).posted).toBe(1);
    expect(await app.gbpReply.findUniqueOrThrow({ where: { id } })).toMatchObject({ status: 'POSTED', errorCode: null, lastPostedSha256: sha('Terima kasih banyak atas ulasan Anda.') });
  });

  it('an ambiguous answer leaves the reply FAILED/AMBIGUOUS and a second run does not send it', async () => {
    const id = await approved();
    const putReply = vi.fn(async () => ({ ok: false, permanent: false, status: 503, code: 'UNAVAILABLE' }));
    const client = { getReview: vi.fn(async () => ({ ok: true, data: reply404 })), putReply } as unknown as GbpClient;
    const clock = clockFrom(NOW);
    expect((await postReplies(app, client, { clock })).ambiguous).toBe(1);
    await postReplies(app, client, { clock });
    expect(putReply).toHaveBeenCalledTimes(1);
    expect(await app.gbpReply.findUniqueOrThrow({ where: { id } })).toMatchObject({ status: 'FAILED', errorCode: 'AMBIGUOUS' });
  });

  it('a crash after the claim leaves the reply POSTING and unsent, AMBIGUOUS after 15 minutes; "Coba lagi" then needs the confirmation', async () => {
    const id = await approved();
    const clock = clockFrom(NOW);
    await app.gbpReply.update({ where: { id }, data: { status: 'POSTING', attempts: 1, startedAt: clock() } });
    const client = { getReview: vi.fn(async () => ({ ok: true, data: reply404 })), putReply: vi.fn() } as unknown as GbpClient;
    expect((await postReplies(app, client, { clock })).ambiguous).toBe(0);
    clock.advance(STALE_MS + 1000);
    expect((await postReplies(app, client, { clock })).ambiguous).toBe(1);
    expect(client.putReply).not.toHaveBeenCalled();
    expect(await app.gbpReply.findUniqueOrThrow({ where: { id } })).toMatchObject({ status: 'FAILED', errorCode: 'AMBIGUOUS' });
    expect(await retryReply(app, write, id)).toEqual({ ok: false, error: 'NEED_CHECK' });
    expect(await retryReply(app, write, id, true)).toMatchObject({ ok: true, done: 'REPLY_RETRIED' });
    expect(await app.gbpReply.findUniqueOrThrow({ where: { id } })).toMatchObject({ status: 'APPROVED', errorCode: null, attempts: 0 });
  });

  it('a 2xx that comes back after the sweep resolves the AMBIGUOUS reply to POSTED', async () => {
    const id = await approved();
    const clock = clockFrom(NOW);
    const sweeper = { getReview: vi.fn(), putReply: vi.fn() } as unknown as GbpClient;
    const slow = {
      getReview: vi.fn(async () => ({ ok: true, data: reply404 })),
      putReply: vi.fn(async () => {
        clock.advance(STALE_MS + 1000); // Google is slow: another run sweeps this claim meanwhile
        expect((await postReplies(app, sweeper, { clock })).ambiguous).toBe(1);
        return { ok: true, data: null };
      }),
    } as unknown as GbpClient;
    expect(await postReplies(app, slow, { clock })).toMatchObject({ posted: 1, late: 0 });
    expect(await app.gbpReply.findUniqueOrThrow({ where: { id } })).toMatchObject({ status: 'POSTED', errorCode: null });
  });

  it('a reply the owner gave on Google is never overwritten, though the review update time did not move', async () => {
    const id = await approved();
    const putReply = vi.fn();
    const client = { getReview: vi.fn(async () => ({ ok: true, data: { hasReply: true } })), putReply } as unknown as GbpClient;
    expect(await postReplies(app, client, { clock: clockFrom(NOW) })).toMatchObject({ external: 1, posted: 0 });
    expect(putReply).not.toHaveBeenCalled();
    expect(await app.gbpReply.findUniqueOrThrow({ where: { id }, include: { review: true } })).toMatchObject({ status: 'APPROVED', attempts: 0, review: { repliedExternally: true } });
  });

  it('the stats SQL: averages over 30 and 90 days, the count by star, unanswered with its oldest, and the median reply time', async () => {
    const loc = await location();
    const at = (days: number) => new Date(NOW.getTime() - days * 86_400_000);
    const mk = (n: string, rating: number, days: number, extra: Record<string, unknown> = {}) => app.gbpReview.create({ data: { locationId: loc.id, googleName: `accounts/1/locations/2/reviews/${n}`, rating, comment: null, createdOn: at(days), googleUpdatedAt: at(days), ...extra } });
    await mk('r1', 5, 2);
    await mk('r2', 1, 10);
    await mk('r3', 3, 60);
    const answered = await mk('r4', 4, 5);
    await mk('r5', 4, 6, { repliedExternally: true });
    await app.gbpReply.create({ data: { reviewId: answered.id, body: 'Terima kasih.', author: 'AGENT_TEMPLATE', firstPostedAt: new Date(answered.createdOn.getTime() + 2 * 3600_000) } });
    const [s] = await locationStats(app, NOW);
    expect(s).toMatchObject({ title: 'Depot A', stars: [1, 0, 1, 2, 1], unanswered: 3, medianReplySeconds: 7200 });
    expect(s!.avg30).toBeCloseTo((5 + 1 + 4 + 4) / 4);
    expect(s!.avg90).toBeCloseTo((5 + 1 + 3 + 4 + 4) / 5);
    expect(s!.oldestUnansweredAt?.getTime()).toBe(at(60).getTime());
  });

  it('retention: comments older than 12 months are nulled, rows older than 24 months are deleted with their reply, once a day', async () => {
    const loc = await location();
    const months = (m: number) => new Date(Date.UTC(2026, 11 - m, 10, 3));
    const mk = (n: string, m: number) => app.gbpReview.create({ data: { locationId: loc.id, googleName: `accounts/1/locations/2/reviews/${n}`, rating: 5, comment: 'Teks', createdOn: months(m), googleUpdatedAt: months(m) } });
    const fresh = await mk('new', 11);
    const old = await mk('old', 13);
    const gone = await mk('gone', 25);
    await app.gbpReply.create({ data: { reviewId: gone.id, body: 'Terima kasih.', author: 'AGENT_TEMPLATE' } });
    expect(await retainReviews(app, NOW, TODAY)).toEqual({ nulled: 2, deleted: 1 });
    expect(await app.gbpReview.findUniqueOrThrow({ where: { id: fresh.id } })).toMatchObject({ comment: 'Teks' });
    expect(await app.gbpReview.findUniqueOrThrow({ where: { id: old.id } })).toMatchObject({ comment: null });
    expect(await app.gbpReview.findUnique({ where: { id: gone.id } })).toBeNull();
    expect(await app.gbpReply.count()).toBe(0);
    expect(await retainReviews(app, NOW, TODAY)).toBeNull();
  });
});
