import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/llm/call', () => ({ askLlm: vi.fn() }));
import { askLlm } from '@/lib/llm/call';

import type { GbpClient, GbpReviewInfo } from './client';
import { replyTemplate, reviewVersion } from './reply';
import { draftOnDemand, MAX_PAGES, retainReviews, syncReviews } from './reviews';

const ID = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const NOW = new Date('2026-12-10T03:00:00Z');
const TODAY = '2026-12-10';
const TEXT = 'Teks ulasan rahasia dari orang asing';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;
const info = (n: number, over: Partial<GbpReviewInfo> = {}): GbpReviewInfo => ({ name: `accounts/1/locations/55/reviews/r${n}`, rating: 5, comment: TEXT, createTime: '2026-12-09T01:00:00Z', updateTime: '2026-12-09T01:00:00Z', hasReply: false, ...over });

function fake(known: Row[] = [], opts: { agent?: boolean; locations?: Row[]; logged?: number } = {}) {
  const reviews: Row[] = known.map((k, i) => ({ id: ID(i + 1), locationId: ID(9), reply: null, createdOn: new Date('2026-12-09T01:00:00Z'), ...k }));
  const replies: Row[] = reviews.flatMap((r) => (r.reply ? [r.reply] : []));
  const logs: Row[] = [];
  const events: Row[] = [];
  const raw: string[] = [];
  let seq = 50;
  const db = {
    agent: { findUnique: async () => (opts.agent === false ? null : { id: 'reputasi', name: 'Reputasi', bossRole: 'MARKETING' }) },
    gbpLocation: { findMany: async () => opts.locations ?? [{ id: ID(9), googleName: 'locations/55' }] },
    gbpReview: {
      findUnique: async ({ where }: { where: { googleName?: string; id?: string } }) => reviews.find((r) => (where.googleName ? r.googleName === where.googleName : r.id === where.id)) ?? null,
      createMany: async ({ data }: { data: Row[] }) => {
        const fresh = data.filter((d) => !reviews.some((r) => r.googleName === d.googleName));
        fresh.forEach((d) => reviews.push({ id: ID(++seq - 40), reply: null, ...d }));
        return { count: fresh.length };
      },
      update: async ({ where, data }: { where: { id: string }; data: Row }) => Object.assign(reviews.find((r) => r.id === where.id)!, data),
    },
    gbpReply: {
      createMany: async ({ data }: { data: Row[] }) => {
        const fresh = data.filter((d) => !replies.some((r) => r.reviewId === d.reviewId));
        fresh.forEach((d) => {
          const row = { id: ID(++seq - 40), status: 'DRAFT', ...d };
          replies.push(row);
          reviews.find((r) => r.id === d.reviewId)!.reply = row;
        });
        return { count: fresh.length };
      },
      update: async ({ where, data }: { where: { id: string }; data: Row }) => Object.assign(replies.find((r) => r.id === where.id)!, data),
    },
    hdEvent: { createMany: async ({ data }: { data: Row[] }) => ({ count: data.filter((d) => !events.some((e) => e.eventId === d.eventId) && events.push(d)).length }) },
    agentWorkLog: { create: async ({ data }: { data: Row }) => logs.push(data), count: async () => opts.logged ?? 0 },
    $executeRaw: async (s: TemplateStringsArray) => (raw.push(s.join('?')), 3),
  };
  return { db: db as never, reviews, replies, logs, events, raw };
}
const pages = (...list: GbpReviewInfo[][]): GbpClient => {
  let i = 0;
  return { listReviews: vi.fn(async () => ({ ok: true, data: { reviews: list[i] ?? [], ...(i + 1 < list.length ? { nextPageToken: `p${++i}` } : {}) } })) } as never;
};
const run = (f: ReturnType<typeof fake>, client: GbpClient, llm: { entityId: string | null } | null = null) => syncReviews(f.db, client, { now: NOW, today: TODAY, llm, go: async () => true });

afterEach(() => vi.restoreAllMocks());

describe('reading reviews in', () => {
  it('stores a review without a reply and drafts the template for its rating; a reply already on Google gets no draft', async () => {
    const f = fake();
    const out = await run(f, pages([info(1, { rating: 5 }), info(2, { rating: 3, hasReply: true })]));
    expect(out).toMatchObject({ fetched: 2, created: 2, drafts: 1, lastError: null });
    expect(f.reviews.map((r) => [r.rating, r.repliedExternally])).toEqual([[5, false], [3, true]]);
    expect(f.replies).toHaveLength(1);
    expect(f.replies[0]).toMatchObject({ body: replyTemplate(5), author: 'AGENT_TEMPLATE', model: null, status: 'DRAFT' });
  });

  it('stops at the first review it knows with an unchanged update time', async () => {
    const f = fake([{ googleName: info(2).name, rating: 5, comment: TEXT, googleUpdatedAt: new Date(info(2).updateTime) }]);
    const client = pages([info(1), info(2), info(3)]);
    const out = await run(f, client);
    expect(out).toMatchObject({ fetched: 2, created: 1 });
    expect(f.reviews.map((r) => r.googleName)).toEqual([info(2).name, info(1).name]);
  });

  it('reads five pages at most per location', async () => {
    const f = fake();
    const client = pages(...Array.from({ length: 8 }, (_, i) => [info(i + 1)]));
    await run(f, client);
    expect(client.listReviews).toHaveBeenCalledTimes(MAX_PAGES);
  });

  it('keeps the failure code and goes on, never the body', async () => {
    const f = fake();
    const client = { listReviews: vi.fn(async () => ({ ok: false, permanent: true, status: 403, code: 'PERMISSION_DENIED' })) } as never as GbpClient;
    expect(await run(f, client)).toMatchObject({ failed: 1, lastError: 'PERMISSION_DENIED' });
    const thrown = { listReviews: vi.fn(async () => Promise.reject(new Error(TEXT))) } as never as GbpClient;
    expect(await run(fake(), thrown)).toMatchObject({ failed: 1, lastError: 'NETWORK' });
  });

  it('changed review text sends its reply back to DRAFT and says the review changed (the approved version stays on the row)', async () => {
    const was = new Date('2026-12-08T01:00:00Z');
    const reply = { id: ID(5), reviewId: ID(1), status: 'PENDING', author: 'PERSON', body: 'Balasan saya.', submittedBy: ID(7), decidedBy: null, reviewVersion: reviewVersion(TEXT, was) };
    const f = fake([{ googleName: info(1).name, rating: 5, comment: TEXT, googleUpdatedAt: was, reply }]);
    const out = await run(f, pages([info(1, { comment: 'Sekarang saya kecewa', updateTime: '2026-12-09T05:00:00Z' })]));
    expect(out.changed).toBe(1);
    expect(f.replies[0]).toMatchObject({ status: 'DRAFT', decidedBy: null, body: 'Balasan saya.', reviewVersion: reviewVersion(TEXT, was) });
    expect(f.reviews[0]).toMatchObject({ comment: 'Sekarang saya kecewa' });
    expect(f.replies[0]!.reviewVersion).not.toBe(reviewVersion('Sekarang saya kecewa', new Date('2026-12-09T05:00:00Z')));
  });

  it('an agent draft is worded again for a changed rating; an update with the same text and rating changes nothing', async () => {
    const was = new Date('2026-12-08T01:00:00Z');
    const reply = { id: ID(5), reviewId: ID(1), status: 'APPROVED', author: 'AGENT_TEMPLATE', body: replyTemplate(5), decidedBy: ID(7), reviewVersion: reviewVersion(TEXT, was) };
    const f = fake([{ googleName: info(1).name, rating: 5, comment: TEXT, googleUpdatedAt: was, reply }]);
    expect((await run(f, pages([info(1, { rating: 1, updateTime: '2026-12-09T05:00:00Z' })]))).changed).toBe(1);
    expect(f.replies[0]).toMatchObject({ status: 'DRAFT', body: replyTemplate(1), decidedBy: null });
    const g = fake([{ googleName: info(1).name, rating: 5, comment: TEXT, googleUpdatedAt: was, reply: { id: ID(5), reviewId: ID(1), status: 'APPROVED', author: 'AGENT_TEMPLATE', body: replyTemplate(5), decidedBy: ID(7) } }]);
    expect((await run(g, pages([info(1, { updateTime: '2026-12-09T05:00:00Z' })]))).changed).toBe(0);
    expect(g.replies[0]).toMatchObject({ status: 'APPROVED' });
  });

  it('our own posted reply showing up on Google is not an answer from elsewhere; a reply added on Google is', async () => {
    const was = new Date('2026-12-08T01:00:00Z');
    const mine = { id: ID(5), reviewId: ID(1), status: 'POSTED', author: 'AGENT_TEMPLATE', body: 'x', firstPostedAt: was };
    const f = fake([{ googleName: info(1).name, rating: 5, comment: TEXT, googleUpdatedAt: was, reply: mine }, { googleName: info(2).name, rating: 5, comment: TEXT, googleUpdatedAt: was, reply: { id: ID(6), reviewId: ID(2), status: 'DRAFT', author: 'AGENT_TEMPLATE', body: 'x' } }]);
    await run(f, pages([info(1, { hasReply: true, updateTime: '2026-12-09T05:00:00Z' }), info(2, { hasReply: true, updateTime: '2026-12-09T05:00:00Z' })]));
    expect(f.reviews.map((r) => r.repliedExternally)).toEqual([false, true]);
  });

  it('queues one staff notice per location per day for new 1-2 star reviews, and none for 3-5', async () => {
    const f = fake();
    const first = await run(f, pages([info(1, { rating: 1 }), info(2, { rating: 2 })]));
    expect(first.notices).toBe(1);
    expect(f.events).toHaveLength(1);
    expect(f.events[0]).toMatchObject({ event: 'ai.agent_notice', data: { agentId: 'reputasi', kind: 'FLAG' } });
    expect(JSON.stringify(f.events)).not.toContain(TEXT);
    expect((await run(f, pages([info(3, { rating: 1 })]))).notices).toBe(0);
    expect(f.events).toHaveLength(1);
    expect((await run(fake(), pages([info(1, { rating: 3 }), info(2, { rating: 5 })]))).notices).toBe(0);
  });

  it('uses the model only through the guard and keeps the template when it refuses', async () => {
    vi.mocked(askLlm).mockResolvedValue({ ok: false, reason: 'PERSONAL_DATA' } as never);
    const f = fake();
    await run(f, pages([info(1, { rating: 2 })]), { entityId: '00000000-0000-4000-8000-000000000080' });
    expect(askLlm).toHaveBeenCalledWith(f.db, expect.objectContaining({ purpose: 'agent:reputasi', personalData: true }));
    expect(f.replies[0]).toMatchObject({ body: replyTemplate(2), author: 'AGENT_TEMPLATE' });
  });

  it('a first sync drafts nothing (and calls no model) for a review older than 30 days, and sends no notice for it, however low the stars', async () => {
    vi.mocked(askLlm).mockClear();
    const f = fake();
    const old = { createTime: '2026-10-01T01:00:00Z', updateTime: '2026-10-01T01:00:00Z' };
    const out = await run(f, pages([info(1, { rating: 1, ...old }), info(2, { rating: 2, ...old }), info(3, { rating: 4 })]), { entityId: '00000000-0000-4000-8000-000000000080' });
    expect(out).toMatchObject({ created: 3, drafts: 1, notices: 0 });
    expect(f.replies).toHaveLength(1);
    expect(f.events).toHaveLength(0);
    expect(askLlm).toHaveBeenCalledTimes(1);
  });

  it('the notice fires for a 1-2 star review created within the last 2 days, not for one of 3 days ago', async () => {
    expect((await run(fake(), pages([info(1, { rating: 1, createTime: '2026-12-07T01:00:00Z', updateTime: '2026-12-07T01:00:00Z' })]))).notices).toBe(0);
    expect((await run(fake(), pages([info(1, { rating: 1, createTime: '2026-12-08T04:00:00Z', updateTime: '2026-12-08T04:00:00Z' })]))).notices).toBe(1);
  });

  it('names the locations whose walk failed, so nothing is posted there', async () => {
    const client = { listReviews: vi.fn(async () => ({ ok: false, permanent: false, status: 503, code: 'UNAVAILABLE' })) } as never as GbpClient;
    expect(await run(fake(), client)).toMatchObject({ failedLocations: [ID(9)] });
    expect(await run(fake(), pages([info(1)]))).toMatchObject({ failedLocations: [] });
  });

  it('"Buat draf" makes the draft of an older review on request, once, with the same checks', async () => {
    const f = fake([{ googleName: info(1).name, rating: 2, comment: TEXT, googleUpdatedAt: new Date(info(1).updateTime), repliedExternally: false }]);
    const write = { read: true, manage: false, stop: false, role: 'MARKETING' };
    expect(await draftOnDemand(f.db, write, ID(1), null)).toMatchObject({ ok: true });
    expect(f.replies[0]).toMatchObject({ body: replyTemplate(2), author: 'AGENT_TEMPLATE' });
    expect(await draftOnDemand(f.db, write, ID(1), null)).toEqual({ ok: false, error: 'WRONG_STATE' });
    expect(await draftOnDemand(f.db, { ...write, role: 'FINANCE' }, ID(1), null)).toEqual({ ok: false, error: 'NOT_ALLOWED' });
  });

  it('writes counts to the work log and nothing of the review, and logs nothing to the console', async () => {
    const spies = (['log', 'warn', 'error', 'info'] as const).map((k) => vi.spyOn(console, k).mockImplementation(() => undefined));
    const f = fake();
    await run(f, pages([info(1)]));
    expect(f.logs).toHaveLength(1);
    expect(JSON.stringify(f.logs, (_k, v) => (typeof v === 'bigint' ? String(v) : v))).not.toContain(TEXT);
    expect(spies.flatMap((s) => s.mock.calls)).toEqual([]);
  });
});

describe('retention', () => {
  it('nulls comments after 12 months and deletes rows after 24, once a WIB day, in one place', async () => {
    const f = fake();
    expect(await retainReviews(f.db, NOW, TODAY)).toEqual({ nulled: 3, deleted: 3 });
    expect(f.raw[0]).toMatch(/SET comment = NULL.*interval '12 months'/);
    expect(f.raw[1]).toMatch(/DELETE FROM gbp_reviews.*interval '24 months'/);
    expect(f.logs[0]).toMatchObject({ kind: 'GBP_RETENTION', summary: 'nulled=3 deleted=3' });
    const again = fake([], { logged: 1 });
    expect(await retainReviews(again.db, NOW, TODAY)).toBeNull();
    expect(again.raw).toEqual([]);
  });
});
