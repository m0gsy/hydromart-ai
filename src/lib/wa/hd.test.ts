import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { forgetMachineToken } from '@/lib/agents/machine';
import { fetchDepots, forgetDepots, pullOptOuts, pushOptOuts } from './hd';

const env = { HYDROMART_API_URL: 'https://api.example', HYDROMART_MACHINE_ID: 'machine-1', HYDROMART_MACHINE_SECRET: 'secret-0000000000000000000000000000' };
const TOKEN = 'a'.repeat(40);
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

/** A fetch that trades the machine token, then answers `routes` by path. */
function fake(routes: Record<string, () => Response>) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const f = vi.fn(async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    if (url.endsWith('/auth/api/v1/auth/machine/token')) return json(200, { tokenType: 'Bearer', accessToken: TOKEN, expiresIn: 900 });
    const hit = Object.entries(routes).find(([path]) => url.includes(path));
    return hit ? hit[1]() : json(404, {});
  }) as unknown as typeof fetch;
  return { f, calls };
}
const item = (over: Record<string, unknown> = {}) => ({ id: '00000000-0000-4000-8000-000000000001', seq: 5, phone: '6281234567890', purpose: 'MARKETING', granted: false, source: 'APP', recordedAt: '2026-11-29T05:00:00.000Z', ...over });

beforeEach(() => {
  forgetMachineToken();
  forgetDepots();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

describe('pullOptOuts', () => {
  it('asks after the cursor with the machine token and reads the page', async () => {
    const { f, calls } = fake({ '/crm/api/v1/whatsapp/opt-outs': () => json(200, { items: [item(), item({ id: 'x', purpose: 'UTILITY' }), { id: 1 }], nextAfter: 9 }) });
    const got = await pullOptOuts(4, { env, fetchImpl: f });
    expect(got).toMatchObject({ ok: true, nextAfter: 9 });
    expect(got.ok && got.items.map((i) => i.id)).toEqual(['00000000-0000-4000-8000-000000000001']);
    const read = calls.find((c) => c.url.includes('opt-outs'))!;
    expect(read.url).toContain('after=4&limit=500');
    expect((read.init?.headers as Record<string, string>).authorization).toBe(`Bearer ${TOKEN}`);
  });
  it('answers an error name for no machine account, an HTTP status and a shape it does not know', async () => {
    expect(await pullOptOuts(0, { env: {}, fetchImpl: fake({}).f })).toEqual({ ok: false, error: 'NO_MACHINE_ACCOUNT' });
    expect(await pullOptOuts(0, { env, fetchImpl: fake({ opt: () => json(403, {}) }).f })).toEqual({ ok: false, error: 'HTTP_403' });
    expect(await pullOptOuts(0, { env, fetchImpl: fake({ opt: () => json(200, { items: 'x' }) }).f })).toEqual({ ok: false, error: 'ANSWER' });
  });
});

describe('pushOptOuts', () => {
  const row = { eventId: 'wa2:7', phone: '6281234567890', purpose: 'MARKETING', granted: false, recordedAt: '2026-11-29T05:00:00.000Z' } as const;
  it('posts the items as the contract says', async () => {
    const { f, calls } = fake({ 'opt-outs': () => json(200, { accepted: 1, duplicates: 0 }) });
    expect(await pushOptOuts([row], { env, fetchImpl: f })).toEqual({ ok: true });
    const post = calls.find((c) => c.init?.method === 'POST' && c.url.includes('opt-outs'))!;
    expect(JSON.parse(post.init!.body as string)).toEqual({ items: [row] });
  });
  it('is not ok for 400, 403 and 503, and says so without the body', async () => {
    for (const status of [400, 403, 503]) expect(await pushOptOuts([row], { env, fetchImpl: fake({ 'opt-outs': () => json(status, { message: '6281234567890' }) }).f })).toEqual({ ok: false, error: `HTTP_${status}` });
  });
});

describe('fetchDepots', () => {
  const depot = { name: 'Depot Pekayon', address: 'Jl. Raya 1', city: 'Bekasi', qualityHold: { active: false }, operatingHours: { mon: { open: '08:00', close: '17:00' } }, holidays: [] };
  it('reduces the anonymous list, marks a held depot, reads today, and keeps it 10 minutes', async () => {
    const { f, calls } = fake({ '/depot/api/v1/depots': () => json(200, { items: [depot, { ...depot, name: 'Tahan', qualityHold: { active: true } }, { name: 5 }] }) });
    const now = new Date('2026-11-30T03:00:00Z');
    const list = await fetchDepots({ env, fetchImpl: f }, now);
    expect(list).toEqual([
      { name: 'Depot Pekayon', address: 'Jl. Raya 1', city: 'Bekasi', held: false, hours: '08:00-17:00', holiday: null },
      { name: 'Tahan', address: 'Jl. Raya 1', city: 'Bekasi', held: true, hours: '08:00-17:00', holiday: null },
    ]);
    expect(calls.some((c) => (c.init?.headers as Record<string, string> | undefined)?.authorization)).toBe(false);
    await fetchDepots({ env, fetchImpl: f }, new Date(now.getTime() + 9 * 60_000));
    expect(calls.filter((c) => c.url.includes('/depot/api/v1/depots'))).toHaveLength(1);
    await fetchDepots({ env, fetchImpl: f }, new Date(now.getTime() + 11 * 60_000));
    expect(calls.filter((c) => c.url.includes('/depot/api/v1/depots'))).toHaveLength(2);
  });
  it('answers null when HD cannot be read', async () => {
    expect(await fetchDepots({ env: {}, fetchImpl: fake({}).f })).toBeNull();
    expect(await fetchDepots({ env, fetchImpl: fake({ depots: () => json(503, {}) }).f })).toBeNull();
    expect(await fetchDepots({ env, fetchImpl: fake({ depots: () => json(200, { nope: 1 }) }).f })).toBeNull();
  });
});
