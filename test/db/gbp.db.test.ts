import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';

import type { PrismaClient } from '@/generated/prisma/client';
import { describeDb, type FreshDatabase, freshDatabase } from './fresh-db';

// AI-20a on real Postgres, as the app's role: the single paused-by-default state row, the location rules, one
// publication per item and location, the review rating, and the reply's second-person and draft-first rules.
// No Google call is made here. Every reply state is reached through the real path (a DRAFT, then an update).
// CI is the proof. Times are not compared with the clock: rows take the DB clock for created_at.
const WRITER = randomUUID();
const EDITOR = randomUUID();
const BOSS = randomUUID();
const VERSION = 'a'.repeat(64);
const WHEN = new Date('2026-12-03T03:00:00.000Z');

describeDb('AI-20a: Google Business Profile on real Postgres', () => {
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
      for (const table of ['gbp_replies', 'gbp_reviews', 'gbp_publications', 'gbp_locations', 'content_claims', 'content_items']) await tx.$executeRawUnsafe(`DELETE FROM ${table}`);
    });
  });

  const location = (over: Record<string, unknown> = {}) => app.gbpLocation.create({ data: { googleName: `locations/${randomUUID().slice(0, 8)}`, title: 'Depot A', ...over } });
  const review = async (over: Record<string, unknown> = {}) => {
    const loc = await location();
    return app.gbpReview.create({ data: { locationId: loc.id, googleName: `accounts/1/locations/2/reviews/${randomUUID().slice(0, 8)}`, rating: 5, comment: 'Mantap', createdOn: WHEN, googleUpdatedAt: WHEN, ...over } });
  };
  const draft = async (over: Record<string, unknown> = {}) => {
    const r = await review();
    return app.gbpReply.create({ data: { reviewId: r.id, body: 'Terima kasih.', author: 'AGENT_TEMPLATE', ...over } });
  };
  const submitted = async (over: Record<string, unknown> = {}) => {
    const d = await draft(over);
    return app.gbpReply.update({ where: { id: d.id }, data: { status: 'PENDING', submittedBy: WRITER, lastEditedBy: EDITOR, reviewVersion: VERSION } });
  };

  it('starts paused, with one state row, and agent Reputasi seeded but not built', async () => {
    expect(await app.gbpState.findMany()).toMatchObject([{ id: 1, paused: true, lastSyncOkAt: null, lastError: null }]);
    await expect(app.gbpState.create({ data: { id: 2 } })).rejects.toThrow();
    expect(await app.agent.findUnique({ where: { id: 'reputasi' } })).toMatchObject({ bossRole: 'MARKETING', build: 'NOT_BUILT', sortOrder: 13 });
  });

  it('a location starts inactive, and only a verified one may be active', async () => {
    expect(await location()).toMatchObject({ active: false, verified: false });
    await expect(location({ active: true })).rejects.toThrow();
    expect(await location({ active: true, verified: true })).toMatchObject({ active: true });
    const loc = await location();
    await expect(location({ googleName: loc.googleName })).rejects.toThrow();
  });

  it('takes a GOOGLE_BUSINESS content item and posts it once per location', async () => {
    const loc = await location();
    const item = await app.contentItem.create({ data: { scheduledOn: '2026-12-10', channel: 'GOOGLE_BUSINESS', topic: 'LAYANAN_DEPOT', title: 'Jam buka', body: 'Buka pukul 07.00.', author: 'AGENT_TEMPLATE' } });
    const pub = await app.gbpPublication.create({ data: { contentItemId: item.id, locationId: loc.id } });
    expect(pub).toMatchObject({ status: 'QUEUED', attempts: 0 });
    // A double run cannot queue the same item at the same place twice.
    await expect(app.gbpPublication.create({ data: { contentItemId: item.id, locationId: loc.id } })).rejects.toThrow();
    // POSTED needs the post name and time.
    await expect(app.gbpPublication.update({ where: { id: pub.id }, data: { status: 'POSTED' } })).rejects.toThrow();
    expect(await app.gbpPublication.update({ where: { id: pub.id }, data: { status: 'POSTED', googlePostName: 'accounts/1/locations/2/localPosts/3', postedAt: WHEN, searchUrl: 'https://g.co/p/3' } })).toMatchObject({ status: 'POSTED' });
    await expect(app.gbpPublication.update({ where: { id: pub.id }, data: { searchUrl: 'http://not-https' } })).rejects.toThrow();
  });

  it('keeps a rating from 1 to 5 and one row per Google review', async () => {
    for (const rating of [0, 6]) await expect(review({ rating })).rejects.toThrow();
    const r = await review({ rating: 1, comment: null });
    expect(r.comment).toBeNull();
    await expect(app.gbpReview.create({ data: { locationId: r.locationId, googleName: r.googleName, rating: 3, createdOn: WHEN, googleUpdatedAt: WHEN } })).rejects.toThrow();
  });

  it('a reply is born a draft, one per review', async () => {
    const r = await review();
    await expect(db.superuser.gbpReply.create({ data: { reviewId: r.id, body: 'x', author: 'PERSON', status: 'PENDING', submittedBy: WRITER, reviewVersion: VERSION } })).rejects.toThrow(/always a draft/);
    await app.gbpReply.create({ data: { reviewId: r.id, body: 'Terima kasih.', author: 'AGENT_TEMPLATE' } });
    await expect(app.gbpReply.create({ data: { reviewId: r.id, body: 'Dua', author: 'AGENT_TEMPLATE' } })).rejects.toThrow();
  });

  it('refuses a reply over 1000 characters, an LLM draft without a model and a model on a template draft', async () => {
    await expect(draft({ body: 'a'.repeat(1001) })).rejects.toThrow();
    await expect(draft({ author: 'AGENT_LLM' })).rejects.toThrow();
    await expect(draft({ model: 'claude-x' })).rejects.toThrow();
    expect(await draft({ author: 'AGENT_LLM', model: 'claude-x' })).toMatchObject({ author: 'AGENT_LLM' });
  });

  it('needs a submitter and a review version to be PENDING', async () => {
    const d = await draft();
    await expect(app.gbpReply.update({ where: { id: d.id }, data: { status: 'PENDING' } })).rejects.toThrow();
    await expect(app.gbpReply.update({ where: { id: d.id }, data: { status: 'PENDING', submittedBy: WRITER } })).rejects.toThrow();
    expect(await app.gbpReply.update({ where: { id: d.id }, data: { status: 'PENDING', submittedBy: WRITER, reviewVersion: VERSION } })).toMatchObject({ status: 'PENDING' });
  });

  it('the approver is a second person: never the submitter nor the last editor', async () => {
    const p = await submitted();
    for (const who of [WRITER, EDITOR]) {
      await expect(app.gbpReply.update({ where: { id: p.id }, data: { status: 'APPROVED', decidedBy: who, decidedAt: WHEN } })).rejects.toThrow();
    }
    expect(await app.gbpReply.update({ where: { id: p.id }, data: { status: 'APPROVED', decidedBy: BOSS, decidedAt: WHEN } })).toMatchObject({ status: 'APPROVED' });
  });

  it('keeps decided_by in step with the status, and POSTED needs its time', async () => {
    const p = await submitted();
    await expect(app.gbpReply.update({ where: { id: p.id }, data: { decidedBy: BOSS, decidedAt: WHEN } })).rejects.toThrow();
    await app.gbpReply.update({ where: { id: p.id }, data: { status: 'APPROVED', decidedBy: BOSS, decidedAt: WHEN } });
    await expect(app.gbpReply.update({ where: { id: p.id }, data: { status: 'POSTED' } })).rejects.toThrow();
    expect(await app.gbpReply.update({ where: { id: p.id }, data: { status: 'POSTED', postedAt: WHEN } })).toMatchObject({ status: 'POSTED' });
    // A changed review sends the reply back to DRAFT, with the approval cleared.
    expect(await app.gbpReply.update({ where: { id: p.id }, data: { status: 'DRAFT', decidedBy: null, decidedAt: null, postedAt: null } })).toMatchObject({ status: 'DRAFT' });
  });

  it('a decided reply keeps its submitter, editor and approver, so the second-person rule cannot be sidestepped', async () => {
    const p = await submitted();
    await app.gbpReply.update({ where: { id: p.id }, data: { status: 'APPROVED', decidedBy: BOSS, decidedAt: WHEN } });
    await expect(app.gbpReply.update({ where: { id: p.id }, data: { lastEditedBy: BOSS } })).rejects.toThrow(/keeps its submitter/);
    await expect(app.gbpReply.update({ where: { id: p.id }, data: { submittedBy: randomUUID() } })).rejects.toThrow(/keeps its submitter/);
    await expect(app.gbpReply.update({ where: { id: p.id }, data: { decidedBy: randomUUID() } })).rejects.toThrow(/keeps its submitter/);
  });

  it('deleting a review takes its reply with it; a location with reviews cannot be deleted', async () => {
    const d = await draft();
    const r = await app.gbpReview.findUniqueOrThrow({ where: { id: d.reviewId } });
    await expect(app.gbpLocation.delete({ where: { id: r.locationId } })).rejects.toThrow();
    await app.gbpReview.delete({ where: { id: r.id } });
    expect(await app.gbpReply.count()).toBe(0);
  });
});
