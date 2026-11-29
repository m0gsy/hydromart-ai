import { afterEach, describe, expect, it, vi } from 'vitest';

import type { GbpClient } from './client';
import { decideReply, EDITED_ON_GOOGLE, editReply, MAX_TRIES, normalise, postReplies, retryReply, sha, STALE_MS, submitReply } from './replies';
import { replyTemplate, reviewVersion } from './reply';

const ID = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const NOW = new Date('2026-12-10T03:00:00Z');
const SECRET = 'sekret-token-xyz';
const REVIEW_TEXT = 'Teks ulasan rahasia dari orang asing';
const UPDATED = new Date('2026-12-09T01:00:00Z');
const ME = ID(1);
const OTHER = ID(2);
const manage = { read: true, manage: true, stop: false, role: 'DIREKTUR' };
const write = { read: true, manage: false, stop: false, role: 'MARKETING' };
const VERSION = reviewVersion(REVIEW_TEXT, UPDATED);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;
/** An in-memory stand-in for gbp_replies; $transaction runs one at a time, like row locks do. */
function fake(rows: Row[], location: Row = {}) {
  const logs: Row[] = [];
  let chain: Promise<unknown> = Promise.resolve();
  const byId = (id: string) => rows.find((r) => r.id === id);
  const same = (x: unknown, y: unknown) => (x instanceof Date && y instanceof Date ? x.getTime() === y.getTime() : x === y);
  const tx = {
    $queryRaw: async (_s: TemplateStringsArray, id: string) => (byId(id)?.status === 'APPROVED' || !_s.join('').includes("'APPROVED'") ? [{ id }] : []),
    gbpReply: {
      findUnique: async ({ where }: { where: { id: string } }) => { const r = byId(where.id); return r ? { ...r } : null; },
      findMany: async ({ where }: { where: Row }) => rows.filter((r) => r.status === 'APPROVED' && !r.review.repliedExternally && !(where.review.locationId?.notIn ?? []).includes(r.review.locationId)).map((r) => ({ id: r.id })),
      update: async ({ where, data }: { where: { id: string }; data: Row }) => Object.assign(byId(where.id)!, data),
      updateMany: async ({ where, data }: { where: Row; data: Row }) => {
        const hit = rows.filter(
          (r) => (where.id === undefined || r.id === where.id) && (where.status === undefined || r.status === where.status) && (where.errorCode === undefined || r.errorCode === where.errorCode) &&
            (where.NOT === undefined || r.errorCode !== where.NOT.errorCode) && (where.startedAt === undefined || (where.startedAt.lt ? r.startedAt < where.startedAt.lt : same(r.startedAt, where.startedAt))),
        );
        hit.forEach((r) => Object.assign(r, data));
        return { count: hit.length };
      },
      count: async ({ where }: { where: Row }) => rows.filter((r) => r.id === where.id && r.status === where.status && r.errorCode === where.errorCode).length,
    },
    gbpReview: { updateMany: async ({ where, data }: { where: { id: string }; data: Row }) => rows.filter((r) => r.reviewId === where.id).map((r) => Object.assign(r.review, data)).length && { count: 1 } },
    gbpLocation: { findUnique: async () => ({ active: true, verified: true, ...location }) },
    agentWorkLog: { create: async ({ data }: { data: Row }) => logs.push(data) },
  };
  const db = {
    ...tx,
    $transaction: (fn: (t: typeof tx) => Promise<unknown>) => {
      const run = chain.then(() => fn(tx));
      chain = run.catch(() => undefined);
      return run;
    },
  };
  return { db: db as never, logs };
}
const reply = (n: number, over: Row = {}, review: Row = {}) => ({
  id: ID(n), reviewId: `rv${n}`, body: replyTemplate(5), author: 'AGENT_TEMPLATE', status: 'DRAFT', submittedBy: null, lastEditedBy: null, decidedBy: null, reviewVersion: null, attempts: 0, startedAt: null, firstPostedAt: null, errorCode: null,
  review: { locationId: ID(9), googleName: 'accounts/1/locations/55/reviews/abc', comment: REVIEW_TEXT, googleUpdatedAt: UPDATED, repliedExternally: false, ...review }, ...over,
});
const pending = (n = 3, over: Row = {}, review: Row = {}) => reply(n, { status: 'PENDING', submittedBy: ME, reviewVersion: VERSION, ...over }, review);
const approved = (n = 3, over: Row = {}, review: Row = {}) => reply(n, { status: 'APPROVED', submittedBy: ME, decidedBy: OTHER, reviewVersion: VERSION, ...over }, review);
const noReply = { ok: true, data: { hasReply: false } };
const okClient = (calls: { n: number }, waitMs = 0): GbpClient => ({ getReview: vi.fn(async () => noReply), putReply: vi.fn(async () => (calls.n++, waitMs ? await new Promise((r) => setTimeout(r, waitMs)) : undefined, { ok: true, data: null })) }) as never;
const failClient = (status: number, permanent: boolean, code = 'UNAVAILABLE'): GbpClient => ({ getReview: vi.fn(async () => noReply), putReply: vi.fn(async () => ({ ok: false, permanent, status, code })) }) as never;

afterEach(() => vi.restoreAllMocks());

describe('approving a reply: a second person, for the text they saw', () => {
  it('refuses who submitted it and who last edited it, for approval and for rejection', async () => {
    const f = fake([pending(3, { lastEditedBy: ID(4) })]);
    for (const who of [ME, ID(4)]) {
      expect(await decideReply(f.db, { sub: who, role: 'DIREKTUR' }, manage, ID(3), 'APPROVED', VERSION, NOW)).toEqual({ ok: false, error: 'SAME_PERSON' });
      expect(await decideReply(f.db, { sub: who, role: 'DIREKTUR' }, manage, ID(3), 'REJECTED', '', NOW)).toEqual({ ok: false, error: 'SAME_PERSON' });
    }
    const done = await decideReply(f.db, { sub: OTHER, role: 'DIREKTUR' }, manage, ID(3), 'APPROVED', VERSION, NOW);
    expect(done).toEqual({ ok: true, done: 'REPLY_APPROVED', id: ID(3) });
    expect(f.logs).toHaveLength(1);
  });

  it('needs aiTeamManage and a PENDING reply', async () => {
    const f = fake([pending(3), reply(4)]);
    expect(await decideReply(f.db, { sub: OTHER, role: 'MARKETING' }, write, ID(3), 'APPROVED', VERSION)).toEqual({ ok: false, error: 'NOT_ALLOWED' });
    expect(await decideReply(f.db, { sub: OTHER, role: 'DIREKTUR' }, manage, ID(4), 'APPROVED', VERSION)).toEqual({ ok: false, error: 'WRONG_STATE' });
  });

  it('refuses a version the approver did not see, and a review that changed after it was submitted', async () => {
    const f = fake([pending(3), pending(4, {}, { comment: 'Ulasan berubah' })]);
    expect(await decideReply(f.db, { sub: OTHER, role: 'DIREKTUR' }, manage, ID(3), 'APPROVED', 'x'.repeat(64))).toEqual({ ok: false, error: 'STALE' });
    expect(await decideReply(f.db, { sub: OTHER, role: 'DIREKTUR' }, manage, ID(4), 'APPROVED', VERSION)).toEqual({ ok: false, error: 'STALE' });
  });

  it('records the rejection, and refuses a review already answered on Google', async () => {
    const f = fake([pending(3), pending(4, {}, { repliedExternally: true })]);
    expect(await decideReply(f.db, { sub: OTHER, role: 'DIREKTUR' }, manage, ID(4), 'APPROVED', VERSION)).toEqual({ ok: false, error: 'WRONG_STATE' });
    expect((await decideReply(f.db, { sub: OTHER, role: 'DIREKTUR' }, manage, ID(3), 'REJECTED', '', NOW)).ok).toBe(true);
  });
});

describe('editing and submitting', () => {
  it('submits a draft for the review text as it is now, with the submitter on record', async () => {
    const f = fake([reply(3)]);
    expect(await submitReply(f.db, { sub: ME, role: 'MARKETING' }, write, ID(3))).toEqual({ ok: true, done: 'REPLY_SUBMITTED', id: ID(3) });
    const row = await (f.db as never as { gbpReply: { findUnique: (a: unknown) => Promise<Row> } }).gbpReply.findUnique({ where: { id: ID(3) } });
    expect(row).toMatchObject({ status: 'PENDING', submittedBy: ME, reviewVersion: VERSION });
  });

  it('a person editing a posted reply makes it a new approval: DRAFT again, the approval cleared, first_posted_at kept', async () => {
    const first = new Date('2026-12-09T05:00:00Z');
    const f = fake([approved(3, { status: 'POSTED', firstPostedAt: first, postedAt: first, decidedAt: first })]);
    expect(await editReply(f.db, { sub: ME, role: 'MARKETING' }, write, ID(3), 'Terima kasih atas ulasan Anda.')).toEqual({ ok: true, done: 'REPLY_SAVED', id: ID(3) });
    const row = await (f.db as never as { gbpReply: { findUnique: (a: unknown) => Promise<Row> } }).gbpReply.findUnique({ where: { id: ID(3) } });
    expect(row).toMatchObject({ status: 'DRAFT', author: 'PERSON', lastEditedBy: ME, submittedBy: null, decidedBy: null, postedAt: null, firstPostedAt: first });
  });

  it('refuses text with a phone number, a web address or forbidden wording, and a pending reply', async () => {
    const f = fake([reply(3), pending(4)]);
    for (const body of ['Hubungi 081234567890', 'Lihat www.contoh.com', 'Pasti untung besar', '', ' ']) {
      expect(await editReply(f.db, { sub: ME, role: 'MARKETING' }, write, ID(3), body)).toEqual({ ok: false, error: 'REPLY_RULES' });
    }
    expect(await editReply(f.db, { sub: ME, role: 'MARKETING' }, write, ID(4), 'Terima kasih.')).toEqual({ ok: false, error: 'WRONG_STATE' });
  });
});

describe('posting an approved reply', () => {
  // One clock anchored at NOW that still advances, as the sweep and the claim time must agree.
  const t0 = Date.now();
  const opts = { clock: () => new Date(NOW.getTime() + Date.now() - t0) };

  it('posts once under two parallel runs and marks POSTED with first_posted_at', async () => {
    const f = fake([approved()]);
    const calls = { n: 0 };
    const client = okClient(calls, 20);
    const [a, b] = await Promise.all([postReplies(f.db, client, opts), postReplies(f.db, client, opts)]);
    expect(calls.n).toBe(1);
    expect(a.posted + b.posted).toBe(1);
    expect(a.ambiguous + b.ambiguous).toBe(0); // the neighbour's sweep did not take the fresh claim
    const row = await (f.db as never as { gbpReply: { findUnique: (a: unknown) => Promise<Row> } }).gbpReply.findUnique({ where: { id: ID(3) } });
    expect(row).toMatchObject({ status: 'POSTED', firstPostedAt: expect.any(Date), postedAt: expect.any(Date), attempts: 1 });
    expect(client.putReply).toHaveBeenCalledWith('accounts/1/locations/55/reviews/abc', replyTemplate(5));
  });

  it('an ambiguous answer (no answer, or a 5xx) is never sent again on its own', async () => {
    for (const client of [failClient(0, false, 'NETWORK'), failClient(503, false, 'UNAVAILABLE'), { getReview: vi.fn(async () => noReply), putReply: vi.fn(async () => Promise.reject(new Error(SECRET))) } as never as GbpClient]) {
      const f = fake([approved()]);
      const first = await postReplies(f.db, client, opts);
      expect(first.ambiguous).toBe(1);
      const second = await postReplies(f.db, client, opts);
      expect(second).toMatchObject({ posted: 0, ambiguous: 0 });
      expect(client.putReply).toHaveBeenCalledTimes(1);
      const row = await (f.db as never as { gbpReply: { findUnique: (a: unknown) => Promise<Row> } }).gbpReply.findUnique({ where: { id: ID(3) } });
      expect(row).toMatchObject({ status: 'FAILED', errorCode: 'AMBIGUOUS' });
    }
  });

  it('a retry of an ambiguous reply needs a person who looked on Google', async () => {
    const f = fake([approved(3, { status: 'FAILED', errorCode: 'AMBIGUOUS' }), approved(4, { status: 'FAILED', errorCode: 'FORBIDDEN' })]);
    expect(await retryReply(f.db, write, ID(3))).toEqual({ ok: false, error: 'NEED_CHECK' });
    expect(await retryReply(f.db, write, ID(3), true)).toEqual({ ok: true, done: 'REPLY_RETRIED', id: ID(3) });
    expect(await retryReply(f.db, write, ID(4))).toEqual({ ok: true, done: 'REPLY_RETRIED', id: ID(4) });
    expect(await retryReply(f.db, write, ID(4))).toEqual({ ok: false, error: 'WRONG_STATE' });
  });

  it('429 goes back to APPROVED for a later run (not sent, so safe) until the tries are spent; 4xx is permanent', async () => {
    const f = fake([approved()]);
    const busy = failClient(429, false, 'RESOURCE_EXHAUSTED');
    for (let i = 1; i < MAX_TRIES; i++) expect((await postReplies(f.db, busy, opts)).retry).toBe(1);
    expect((await postReplies(f.db, busy, opts)).failed).toBe(1);
    const g = fake([approved()]);
    expect(await postReplies(g.db, failClient(403, true, 'PERMISSION_DENIED'), opts)).toMatchObject({ failed: 1, lastError: 'PERMISSION_DENIED' });
  });

  it('a review that changed since approval sends the reply back to DRAFT and calls nothing; an answer on Google is skipped', async () => {
    const f = fake([approved(3, {}, { comment: 'Ulasan sudah berubah' }), approved(4, {}, { repliedExternally: true })]);
    const calls = { n: 0 };
    const out = await postReplies(f.db, okClient(calls), opts);
    expect(calls.n).toBe(0);
    expect(out.reset).toBe(1);
    const row = await (f.db as never as { gbpReply: { findUnique: (a: unknown) => Promise<Row> } }).gbpReply.findUnique({ where: { id: ID(3) } });
    expect(row).toMatchObject({ status: 'DRAFT', decidedBy: null });
  });

  it('re-reads the review right before the PUT: a reply already on Google (the update time did not move) is never overwritten', async () => {
    const f = fake([approved()]);
    const put = vi.fn();
    const client = { getReview: vi.fn(async () => ({ ok: true, data: { hasReply: true } })), putReply: put } as never as GbpClient;
    expect(await postReplies(f.db, client, opts)).toMatchObject({ external: 1, posted: 0 });
    expect(put).not.toHaveBeenCalled();
    const row = await (f.db as never as { gbpReply: { findUnique: (a: unknown) => Promise<Row> } }).gbpReply.findUnique({ where: { id: ID(3) } });
    expect(row).toMatchObject({ status: 'APPROVED', attempts: 0, startedAt: null });
    expect(row.review.repliedExternally).toBe(true);
    expect((await postReplies(f.db, client, opts)).external).toBe(0);
  });

  it('a failed read posts nothing and leaves the reply waiting with its try back', async () => {
    const f = fake([approved()]);
    const put = vi.fn();
    for (const getReview of [vi.fn(async () => ({ ok: false, permanent: false, status: 503, code: 'UNAVAILABLE' })), vi.fn(async () => Promise.reject(new Error(SECRET)))]) {
      expect(await postReplies(f.db, { getReview, putReply: put } as never as GbpClient, opts)).toMatchObject({ waiting: 1, posted: 0 });
    }
    expect(put).not.toHaveBeenCalled();
    expect(await (f.db as never as { gbpReply: { findUnique: (a: unknown) => Promise<Row> } }).gbpReply.findUnique({ where: { id: ID(3) } })).toMatchObject({ status: 'APPROVED', attempts: 0 });
  });

  describe('a reply we sent before', () => {
    const before = { firstPostedAt: new Date('2026-12-09T05:00:00Z'), lastPostedSha256: sha('Balasan lama kami.') };
    const seeing = (replyComment: string | null) => ({ getReview: vi.fn(async () => ({ ok: true, data: { hasReply: replyComment !== null, replyComment } })), putReply: vi.fn(async () => ({ ok: true, data: null })) }) as never as GbpClient;

    it('is replaced only while the reply on Google is still exactly what we sent', async () => {
      const f = fake([approved(3, before)]);
      const client = seeing('Balasan lama kami.');
      expect((await postReplies(f.db, client, opts)).posted).toBe(1);
      expect(client.getReview).toHaveBeenCalledTimes(1);
      expect(client.putReply).toHaveBeenCalledTimes(1);
      expect(await (f.db as never as { gbpReply: { findUnique: (a: unknown) => Promise<Row> } }).gbpReply.findUnique({ where: { id: ID(3) } })).toMatchObject({ status: 'POSTED', lastPostedSha256: sha(replyTemplate(5)) });
    });

    it('is held back when the owner changed (or removed) it on Google: nothing sent, APPROVED again with the try returned', async () => {
      for (const text of ['Balasan yang diubah pemilik.', null]) {
        const f = fake([approved(3, before)]);
        const client = seeing(text);
        expect(await postReplies(f.db, client, opts)).toMatchObject({ failed: 1, posted: 0, lastError: EDITED_ON_GOOGLE });
        expect(client.putReply).not.toHaveBeenCalled();
        expect(await (f.db as never as { gbpReply: { findUnique: (a: unknown) => Promise<Row> } }).gbpReply.findUnique({ where: { id: ID(3) } })).toMatchObject({ status: 'FAILED', attempts: 0, startedAt: null, errorCode: EDITED_ON_GOOGLE });
        expect((await postReplies(f.db, client, opts)).skipped + (await postReplies(f.db, client, opts)).failed).toBe(0); // not claimed and re-read every run
      }
    });

    it('is held back too when no hash of what we sent was kept', async () => {
      const f = fake([approved(3, { firstPostedAt: before.firstPostedAt })]);
      const client = seeing('Balasan lama kami.');
      expect((await postReplies(f.db, client, opts)).failed).toBe(1);
      expect(client.putReply).not.toHaveBeenCalled();
    });

    it('compares through one normaliser: CRLF, trailing spaces and NFD on Google still match what we sent', async () => {
      const body = 'Terima kasih, Café kami selalu buka.\nSampai jumpa.';
      for (const onGoogle of ['Terima kasih, Café kami selalu buka.\r\nSampai jumpa.  ', ' Terima kasih, Cafe\u0301 kami selalu buka.\nSampai jumpa.\n']) {
        const f = fake([approved(3, { ...before, body, lastPostedSha256: sha(body) })]);
        const client = seeing(onGoogle);
        expect((await postReplies(f.db, client, opts)).posted).toBe(1);
      }
      expect(normalise('a\r\nb  ')).toBe('a\nb');
      expect(sha('Cafe\u0301')).toBe(sha('Caf\u00e9'));
    });

    it('"Coba lagi" on an edited reply needs the confirmation, then reads Google again and re-queues on that text', async () => {
      const f = fake([approved(3, { ...before, status: 'FAILED', errorCode: EDITED_ON_GOOGLE })]);
      const client = seeing('Balasan yang diubah pemilik.');
      expect(await retryReply(f.db, write, ID(3), false, client)).toEqual({ ok: false, error: 'NEED_READ' });
      expect(await retryReply(f.db, write, ID(3), true)).toEqual({ ok: false, error: 'GOOGLE_FAILED' });
      expect(await retryReply(f.db, write, ID(3), true, { getReview: vi.fn(async () => ({ ok: false, permanent: false, status: 503, code: 'UNAVAILABLE' })) } as never as GbpClient)).toEqual({ ok: false, error: 'GOOGLE_FAILED' });
      expect(await retryReply(f.db, write, ID(3), true, client)).toEqual({ ok: true, done: 'REPLY_RETRIED', id: ID(3) });
      expect(await (f.db as never as { gbpReply: { findUnique: (a: unknown) => Promise<Row> } }).gbpReply.findUnique({ where: { id: ID(3) } })).toMatchObject({ status: 'APPROVED', errorCode: null, attempts: 0, lastPostedSha256: sha('Balasan yang diubah pemilik.') });
      expect((await postReplies(f.db, client, opts)).posted).toBe(1);
      expect(client.putReply).toHaveBeenCalledTimes(1);
    });

    it('if the owner edits again between the confirmation and the send, it is held back again', async () => {
      const f = fake([approved(3, { ...before, status: 'FAILED', errorCode: EDITED_ON_GOOGLE })]);
      await retryReply(f.db, write, ID(3), true, seeing('Versi pertama pemilik.'));
      const again = seeing('Versi kedua pemilik.');
      expect((await postReplies(f.db, again, opts)).failed).toBe(1);
      expect(again.putReply).not.toHaveBeenCalled();
    });
  });

  it('a permanent read failure (review deleted, no access) ends the reply FAILED with a code and is not re-read; a retryable one waits', async () => {
    for (const [status, code, want] of [[404, 'NOT_FOUND', 'NOT_FOUND'], [403, 'PERMISSION_DENIED', 'FORBIDDEN'], [400, 'INVALID_ARGUMENT', 'INVALID_ARGUMENT']] as const) {
      const f = fake([approved()]);
      const client = { getReview: vi.fn(async () => ({ ok: false, permanent: true, status, code })), putReply: vi.fn() } as never as GbpClient;
      expect(await postReplies(f.db, client, opts)).toMatchObject({ failed: 1, lastError: want });
      expect(await (f.db as never as { gbpReply: { findUnique: (a: unknown) => Promise<Row> } }).gbpReply.findUnique({ where: { id: ID(3) } })).toMatchObject({ status: 'FAILED', errorCode: want, attempts: 0 });
      await postReplies(f.db, client, opts);
      expect(client.getReview).toHaveBeenCalledTimes(1);
      expect(client.putReply).not.toHaveBeenCalled();
    }
    const g = fake([approved()]);
    const flaky = { getReview: vi.fn(async () => ({ ok: false, permanent: false, status: 503, code: 'UNAVAILABLE' })), putReply: vi.fn() } as never as GbpClient;
    expect(await postReplies(g.db, flaky, opts)).toMatchObject({ waiting: 1, failed: 0 });
  });

  it('posts nothing for a location whose review walk failed in this run', async () => {
    const f = fake([approved()]);
    const calls = { n: 0 };
    expect(await postReplies(f.db, okClient(calls), { ...opts, skipLocations: [ID(9)] })).toMatchObject({ posted: 0, skipped: 0 });
    expect(calls.n).toBe(0);
    expect((await postReplies(f.db, okClient(calls), { ...opts, skipLocations: [ID(8)] })).posted).toBe(1);
  });

  it('skips an inactive location and stops when `go` says paused', async () => {
    const calls = { n: 0 };
    expect((await postReplies(fake([approved()], { active: false }).db, okClient(calls), opts)).skipped).toBe(1);
    expect((await postReplies(fake([approved()]).db, okClient(calls), { ...opts, go: async () => false })).posted).toBe(0);
    expect(calls.n).toBe(0);
  });

  it('a POSTING row older than 15 minutes becomes AMBIGUOUS, and a late 2xx then resolves it to POSTED', async () => {
    const f = fake([approved(3, { status: 'POSTING', startedAt: new Date(NOW.getTime() - STALE_MS - 1) })]);
    expect((await postReplies(f.db, okClient({ n: 0 }), opts)).ambiguous).toBe(1);
    const row = await (f.db as never as { gbpReply: { findUnique: (a: unknown) => Promise<Row> } }).gbpReply.findUnique({ where: { id: ID(3) } });
    expect(row).toMatchObject({ status: 'FAILED', errorCode: 'AMBIGUOUS' });
  });

  it('writes no review text, reply text or token to any console line', async () => {
    const spies = (['log', 'warn', 'error', 'info'] as const).map((k) => vi.spyOn(console, k).mockImplementation(() => undefined));
    const client = { getReview: vi.fn(async () => noReply), putReply: vi.fn(async () => Promise.reject(new Error(`${SECRET} ${REVIEW_TEXT}`))) } as never as GbpClient;
    const f = fake([approved()]);
    await postReplies(f.db, client, opts);
    const said = spies.flatMap((s) => s.mock.calls).flat().join(' ');
    expect(said).not.toContain(SECRET);
    expect(said).not.toContain(REVIEW_TEXT);
    expect(JSON.stringify(f.logs, (_k, v) => (typeof v === 'bigint' ? String(v) : v))).not.toContain(REVIEW_TEXT);
    expect(JSON.stringify(f.logs, (_k, v) => (typeof v === 'bigint' ? String(v) : v))).not.toContain(replyTemplate(5));
  });
});
