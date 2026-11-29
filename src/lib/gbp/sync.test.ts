import { afterEach, describe, expect, it, vi } from 'vitest';

import { ctaLine } from '@/lib/content/rules';

import type { GbpClient } from './client';
import { ctaUrl, gbpPostOk, hasCta } from './publish';
import { MAX_TRIES, syncPosts } from './sync';

const ID = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const TODAY = '2026-12-10';
const NOW = new Date('2026-12-10T03:00:00Z');
const SECRET = 'sekret-token-xyz';
const BODY = `Depot buka pukul 07.00 setiap hari. ${ctaLine(true)}`;
const claim = { id: ID(7), text: 'Depot buka pukul 07.00 setiap hari.', status: 'APPROVED', validFrom: '2026-12-01', validTo: null as string | null };

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;
/** An in-memory stand-in for the three tables; $transaction runs one at a time, like row locks do. */
function fake(pubs: Row[], item: Row = {}) {
  const items = new Map<string, Row>([[ID(5), { id: ID(5), status: 'APPROVED', scheduledOn: '2026-12-09', topic: 'LAYANAN_DEPOT', title: 'Jam buka', body: BODY, visualBrief: '', claims: [{ claim }], ...item }]]);
  const logs: Row[] = [];
  let chain: Promise<unknown> = Promise.resolve();
  const byId = (id: string) => pubs.find((p) => p.id === id)!;
  const tx = {
    $queryRaw: async (_s: TemplateStringsArray, id: string) => (byId(id)?.status === 'QUEUED' ? [{ id }] : []),
    gbpPublication: {
      findMany: async () => pubs.filter((p) => p.status === 'QUEUED').map((p) => ({ id: p.id })),
      findUnique: async ({ where }: { where: { id: string } }) => {
        const p = byId(where.id);
        return { ...p, location: { googleName: 'locations/55', active: true, verified: true, ...p.location }, contentItem: items.get(p.contentItemId) };
      },
      update: async ({ where, data }: { where: { id: string }; data: Row }) => Object.assign(byId(where.id), data),
      count: async ({ where }: { where: { contentItemId: string } }) => pubs.filter((p) => p.contentItemId === where.contentItemId && p.status !== 'POSTED').length,
    },
    contentItem: { update: async ({ where, data }: { where: { id: string }; data: Row }) => Object.assign(items.get(where.id)!, data) },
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
  return { db: db as never, items, logs };
}
const pub = (n: number, over: Row = {}) => ({ id: ID(n), contentItemId: ID(5), status: 'QUEUED', attempts: 0, ...over });
const okClient = (calls: { n: number }): GbpClient =>
  ({ createLocalPost: vi.fn(async () => (calls.n++, { ok: true, data: { name: 'accounts/1/locations/55/localPosts/9', searchUrl: 'https://g.co/p/9' } })) }) as never;
const failClient = (permanent: boolean, code = 'UNAVAILABLE'): GbpClient => ({ createLocalPost: vi.fn(async () => ({ ok: false, permanent, status: 503, code })) }) as never;
const opts = { today: TODAY, ctaUrl: 'https://ai.example.test/daftar-mitra', now: NOW };

afterEach(() => vi.restoreAllMocks());

describe('posting a queued publication', () => {
  it('posts once, marks POSTED with the post name and search link, and the item TAYANG when every location is done', async () => {
    const calls = { n: 0 };
    const { db, items, logs } = fake([pub(1), pub(2, { location: { googleName: 'locations/56' } })]);
    const r = await syncPosts(db, okClient(calls), opts);
    expect(r).toMatchObject({ posted: 2, failed: 0, cancelled: 0 });
    expect(items.get(ID(5))).toMatchObject({ status: 'TAYANG', tayangOn: TODAY, tayangUrl: 'https://g.co/p/9' });
    expect(logs).toEqual([expect.objectContaining({ agentId: 'reputasi', kind: 'GBP_SYNC', summary: 'posted=2 failed=0 cancelled=0 retry=0' })]);
  });

  it('keeps the item APPROVED while another location is not posted', async () => {
    const { db, items } = fake([pub(1), pub(2, { status: 'FAILED' })]);
    await syncPosts(db, okClient({ n: 0 }), opts);
    expect(items.get(ID(5))!.status).toBe('APPROVED');
  });

  it('never posts twice when two runs go at once (the second finds it taken)', async () => {
    const calls = { n: 0 };
    const { db } = fake([pub(1)]);
    const client = okClient(calls);
    const [a, b] = await Promise.all([syncPosts(db, client, opts), syncPosts(db, client, opts)]);
    expect(calls.n).toBe(1);
    expect(a.posted + b.posted).toBe(1);
    expect(a.skipped + b.skipped).toBe(1);
  });

  it('cancels with CLAIM_CHANGED when a claim was withdrawn or expired since the approval, and does not call Google', async () => {
    for (const changed of [{ ...claim, status: 'WITHDRAWN' }, { ...claim, validTo: '2026-12-09' }]) {
      const calls = { n: 0 };
      const pubs = [pub(1)];
      const { db } = fake(pubs, { claims: [{ claim: changed }] });
      expect(await syncPosts(db, okClient(calls), opts)).toMatchObject({ cancelled: 1, posted: 0 });
      expect(pubs[0]).toMatchObject({ status: 'CANCELLED', errorCode: 'CLAIM_CHANGED' });
      expect(calls.n).toBe(0);
    }
  });

  it('cancels a post whose item is no longer approved, or whose text breaks the Google rules', async () => {
    const a = [pub(1)];
    await syncPosts(fake(a, { status: 'REJECTED' }).db, okClient({ n: 0 }), opts);
    expect(a[0]).toMatchObject({ status: 'CANCELLED', errorCode: 'NOT_APPROVED' });
    const b = [pub(1)];
    await syncPosts(fake(b, { body: 'Depot buka pukul 07.00 setiap hari.' }).db, okClient({ n: 0 }), opts);
    expect(b[0]).toMatchObject({ status: 'CANCELLED', errorCode: 'GBP_RULES' });
  });

  it('retries a retryable failure and gives up on the third try; a permanent one fails at once', async () => {
    const pubs = [pub(1)];
    const { db } = fake(pubs);
    const client = failClient(false);
    for (let i = 1; i < MAX_TRIES; i++) {
      expect(await syncPosts(db, client, opts)).toMatchObject({ retry: 1, failed: 0, lastError: 'UNAVAILABLE' });
      expect(pubs[0]).toMatchObject({ status: 'QUEUED', attempts: i });
    }
    expect(await syncPosts(db, client, opts)).toMatchObject({ failed: 1 });
    expect(pubs[0]).toMatchObject({ status: 'FAILED', attempts: MAX_TRIES, errorCode: 'UNAVAILABLE' });
    expect(await syncPosts(db, client, opts)).toMatchObject({ posted: 0, failed: 0, retry: 0 });
    const hard = [pub(1)];
    expect(await syncPosts(fake(hard).db, failClient(true, 'PERMISSION_DENIED'), opts)).toMatchObject({ failed: 1 });
    expect(hard[0]).toMatchObject({ status: 'FAILED', attempts: 1, errorCode: 'PERMISSION_DENIED' });
  });

  it('fails without calling Google while AI_WEB_URL gives no call-to-action address', async () => {
    const calls = { n: 0 };
    const pubs = [pub(1)];
    await syncPosts(fake(pubs).db, okClient(calls), { ...opts, ctaUrl: null });
    expect(pubs[0]).toMatchObject({ status: 'FAILED', errorCode: 'NO_CTA_URL' });
    expect(calls.n).toBe(0);
  });

  it('logs nothing at all, not even a token or the post text, on any path', async () => {
    const spies = (['log', 'info', 'warn', 'error'] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => undefined));
    const client = { createLocalPost: vi.fn(async () => ({ ok: false, permanent: false, status: 500, code: 'INTERNAL' })) } as never;
    await syncPosts(fake([pub(1)], { claims: [{ claim: { ...claim, status: 'WITHDRAWN' } }] }).db, client, opts);
    await syncPosts(fake([pub(1)]).db, client, opts);
    const printed = spies.flatMap((s) => s.mock.calls.flat()).join(' ');
    expect(printed).not.toContain(SECRET);
    expect(printed).not.toContain('Depot buka');
  });
});

describe('the post text rules', () => {
  it('needs the fixed call to action, at most 1400 characters, no number run and no address', () => {
    expect(hasCta(BODY)).toBe(true);
    expect(hasCta(`Halo. ${ctaLine(false)}`)).toBe(true);
    expect(gbpPostOk(BODY)).toBe(true);
    expect(gbpPostOk('Depot buka setiap hari.')).toBe(false);
    expect(gbpPostOk(`${'a'.repeat(1400)} ${ctaLine(true)}`)).toBe(false);
    expect(gbpPostOk(`Hubungi 081234567890. ${ctaLine(true)}`)).toBe(false);
    expect(gbpPostOk(`Lihat www.contoh.com. ${ctaLine(true)}`)).toBe(false);
  });

  it('builds the one call-to-action address from an https AI_WEB_URL only', () => {
    expect(ctaUrl({ AI_WEB_URL: 'https://ai.example.test/' })).toBe('https://ai.example.test/daftar-mitra');
    expect(ctaUrl({ AI_WEB_URL: 'http://localhost:3002' })).toBeNull();
    expect(ctaUrl({})).toBeNull();
  });
});
