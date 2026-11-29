import { beforeEach, describe, expect, it, vi } from 'vitest';

const TOKEN = 't'.repeat(40);
const KEYS = { GBP_ENABLED: 'true', GBP_CLIENT_ID: 'id', GBP_CLIENT_SECRET: 'sekret-xyz', GBP_REFRESH_TOKEN: 'refresh-xyz', GBP_ACCOUNT_ID: '1234' };
const findState = vi.fn(async () => ({ paused: false }) as { paused: boolean } | null);
const updateState = vi.fn<(args: unknown) => Promise<{ count: number }>>(async () => ({ count: 1 }));
vi.mock('@/lib/events/config', () => ({ n8nConfig: vi.fn(() => ({ origin: 'http://n8n:5678', token: 't'.repeat(40) })) }));
vi.mock('@/lib/db', () => ({ prisma: { gbpState: { findUnique: () => findState(), updateMany: (a: unknown) => updateState(a) } } }));
vi.mock('@/lib/llm-guard', () => ({ isSwitchedOff: vi.fn(async () => false) }));
vi.mock('@/lib/gbp/client', () => ({ createGbpClient: vi.fn(() => ({})) }));
vi.mock('@/lib/gbp/sync', () => ({ syncPosts: vi.fn(async () => ({ posted: 1, failed: 0, cancelled: 0, retry: 0, skipped: 0, lastError: null })) }));
vi.mock('@/lib/gbp/reviews', () => ({
  syncReviews: vi.fn(async () => ({ fetched: 2, created: 1, drafts: 1, lastError: null })),
  retainReviews: vi.fn(async () => ({ nulled: 0, deleted: 0 })),
}));
vi.mock('@/lib/gbp/replies', () => ({ postReplies: vi.fn(async () => ({ posted: 1, failed: 0, lastError: null })) }));
import { createGbpClient } from '@/lib/gbp/client';
import { postReplies } from '@/lib/gbp/replies';
import { retainReviews, syncReviews } from '@/lib/gbp/reviews';
import { syncPosts } from '@/lib/gbp/sync';
import { isSwitchedOff } from '@/lib/llm-guard';
import { wibDate } from '@/lib/read/format';
import { POST } from './route';

const slotOf = (at: number) => {
  const half = Math.floor(at / 1_800_000) * 1_800_000;
  return `ai-gbp-sync:${wibDate(half)}T${new Date(half + 7 * 3_600_000).toISOString().slice(11, 16)}`;
};
const GOOD = () => ({ eventId: slotOf(Date.now()) });
const post = (body: unknown, token: string | null = TOKEN) =>
  POST(new Request('http://aiweb:3000/api/internal/n8n/ai-gbp-sync', { method: 'POST', headers: token ? { authorization: `Bearer ${token}` } : {}, body: typeof body === 'string' ? body : JSON.stringify(body) }));
const setEnv = (env: Record<string, string>) => {
  for (const k of Object.keys(KEYS)) vi.stubEnv(k, env[k] ?? '');
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.unstubAllEnvs();
  setEnv(KEYS);
  findState.mockResolvedValue({ paused: false });
  vi.mocked(isSwitchedOff).mockResolvedValue(false);
});

describe('the n8n route for Google Business posting', () => {
  it('answers off to n8n while GBP_ENABLED is blank, and 401 without the token', async () => {
    setEnv({});
    const r = await post(GOOD());
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ off: true });
    expect((await post(GOOD(), null)).status).toBe(401);
    expect(syncPosts).not.toHaveBeenCalled();
  });

  it('refuses a call without the n8n token or with a wrong one', async () => {
    expect((await post(GOOD(), null)).status).toBe(401);
    expect((await post(GOOD(), 'x'.repeat(40))).status).toBe(401);
  });

  it('is 503 with the key NAMES only, never a value, when a key is blank', async () => {
    setEnv({ ...KEYS, GBP_REFRESH_TOKEN: '' });
    const res = await post(GOOD());
    expect(res.status).toBe(503);
    const text = JSON.stringify(await res.json());
    expect(text).toContain('GBP_REFRESH_TOKEN');
    expect(text).not.toContain('sekret-xyz');
    expect(syncPosts).not.toHaveBeenCalled();
  });

  it.each([['not JSON', 'nope'], ['an array', '[]'], ['no fields', {}], ['another day', { eventId: 'ai-gbp-sync:2026-01-05T08:00' }], ['another event', { eventId: slotOf(Date.now()).replace('ai-gbp-sync', 'ai-lead-sla') }]])('refuses %s', async (_n, body) => {
    expect((await post(body)).status).toBe(400);
    expect(syncPosts).not.toHaveBeenCalled();
  });

  it('accepts this half hour and the one before it', async () => {
    expect((await post({ eventId: slotOf(Date.now() - 1_800_000) })).status).toBe(200);
  });

  it('skips while paused (and when the state row is missing) and while the Reputasi switch is engaged', async () => {
    findState.mockResolvedValueOnce({ paused: true });
    expect(await (await post(GOOD())).json()).toEqual({ skipped: 'paused' });
    findState.mockResolvedValueOnce(null);
    expect(await (await post(GOOD())).json()).toEqual({ skipped: 'paused' });
    vi.mocked(isSwitchedOff).mockResolvedValueOnce(true);
    expect(await (await post(GOOD())).json()).toEqual({ skipped: 'stopped' });
    expect(isSwitchedOff).toHaveBeenCalledWith(expect.anything(), 'agent:reputasi');
    expect(syncPosts).not.toHaveBeenCalled();
    expect(syncReviews).not.toHaveBeenCalled();
    expect(postReplies).not.toHaveBeenCalled();
    expect(createGbpClient).not.toHaveBeenCalled();
  });

  it('posts and answers counts only, noting the sync in the state row', async () => {
    const res = await post(GOOD());
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toMatchObject({ posts: { posted: 1, failed: 0, cancelled: 0, retry: 0, skipped: 0 }, reviews: { fetched: 2, created: 1, drafts: 1 }, replies: { posted: 1, failed: 0 } });
    expect(JSON.stringify(body)).not.toContain('lastError');
    expect(vi.mocked(syncPosts).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(syncReviews).mock.invocationCallOrder[0]!);
    expect(vi.mocked(syncReviews).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(postReplies).mock.invocationCallOrder[0]!);
    expect(updateState).toHaveBeenCalledWith({ where: { id: 1 }, data: { lastSyncOkAt: expect.any(Date), lastError: null } });
  });

  it('runs the retention only after 03:00 WIB, and writes the first error of the run to the state row', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date('2026-12-10T19:10:00Z')); // 02:10 WIB on the 11th
      expect((await post(GOOD())).status).toBe(200);
      expect(retainReviews).not.toHaveBeenCalled();
      vi.setSystemTime(new Date('2026-12-10T20:10:00Z')); // 03:10 WIB
      vi.mocked(syncReviews).mockResolvedValueOnce({ fetched: 0, failed: 1, lastError: 'PERMISSION_DENIED' } as never);
      const res = await post(GOOD());
      expect(await res.json()).toMatchObject({ retention: { nulled: 0, deleted: 0 } });
      expect(retainReviews).toHaveBeenCalledTimes(1);
      expect(updateState).toHaveBeenLastCalledWith({ where: { id: 1 }, data: { lastSyncOkAt: expect.any(Date), lastError: 'PERMISSION_DENIED' } });
    } finally {
      vi.useRealTimers();
    }
  });

  it('answers 503 and logs the error name only when the run throws', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.mocked(syncPosts).mockRejectedValueOnce(new Error('token sekret-xyz leaked'));
    expect((await post(GOOD())).status).toBe(503);
    expect(spy.mock.calls.flat().join(' ')).not.toContain('sekret-xyz');
    spy.mockRestore();
  });
});
