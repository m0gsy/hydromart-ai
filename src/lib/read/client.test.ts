import { beforeEach, describe, expect, it } from 'vitest';

import { CACHE_TTL_MS, createReader, LastGood, outage } from './client';
import { envelope, fakeApi, NOW, P } from './test-api';

const good = envelope({ metricId: 'P-01', value: 5 });
const query = { metric: 'P-01', period: 'day', date: '2026-11-17' };

function reader(routes: Parameters<typeof fakeApi>[0], over: Partial<Parameters<typeof createReader>[0]> = {}) {
  const api = fakeApi(routes);
  const cache = new LastGood();
  let now = NOW;
  const r = createReader({
    apiUrl: 'https://api.example.test',
    token: 'tok',
    account: 'staff-1',
    fetchImpl: api.impl,
    now: () => now,
    cache,
    ...over,
  });
  return { ...r, api, cache, at: (t: number) => (now = t) };
}

beforeEach(() => outage.clear());

describe('one read', () => {
  it('sends the person token as Bearer, once, with its query sorted', async () => {
    const r = reader({ [P]: () => ({ body: good }) });
    const out = await r.answer(P, query);
    expect(out).toEqual({ kind: 'ok', data: good });
    expect(r.api.calls).toHaveLength(1);
    expect(r.api.calls[0]?.auth).toBe('Bearer tok');
    expect([...(r.api.calls[0]?.query.keys() ?? [])]).toEqual(['date', 'metric', 'period']);
  });

  it('401 is expired, and nothing is retried', async () => {
    const r = reader({ [P]: () => ({ status: 401, body: {} }) });
    expect(await r.answer(P, query)).toEqual({ kind: 'expired' });
    expect(r.api.calls).toHaveLength(1);
  });

  it('403 is denied', async () => {
    const r = reader({ [P]: () => ({ status: 403, body: {} }) });
    expect(await r.answer(P, query)).toEqual({ kind: 'denied' });
  });

  it.each([
    [429, 'dibatasi'],
    [500, 'server'],
    [503, 'server'],
    [400, 'jawaban'],
  ] as const)('%i is trouble (%s) with nothing to fall back on', async (status, why) => {
    const r = reader({ [P]: () => ({ status, body: {} }) });
    expect(await r.answer(P, query)).toEqual({ kind: 'trouble', why });
    expect(r.api.calls).toHaveLength(1);
    expect(outage.since).toBe(NOW);
  });

  it('a network error and a body that is not an answer are trouble', async () => {
    expect(await reader({ [P]: () => 'network' }).answer(P, query)).toEqual({ kind: 'trouble', why: 'jaringan' });
    expect(await reader({ [P]: () => ({ body: { hello: 1 } }) }).answer(P, query)).toEqual({ kind: 'trouble', why: 'jawaban' });
    expect(await reader({ [P]: () => ({ body: { ...good, status: 'weird' } }) }).answer(P, query)).toEqual({ kind: 'trouble', why: 'jawaban' });
  });

  it('gives up after the timeout', async () => {
    const r = reader({ [P]: () => 'hang' }, { timeoutMs: 30 });
    expect(await r.answer(P, query)).toEqual({ kind: 'trouble', why: 'timeout' });
  });

  it('gives up when the caller aborts', async () => {
    const ctl = new AbortController();
    const r = reader({ [P]: () => 'hang' }, { signal: ctl.signal, timeoutMs: 5_000 });
    const pending = r.answer(P, query);
    ctl.abort();
    expect(await pending).toEqual({ kind: 'trouble', why: 'timeout' });
  });
});

describe('the last good answer', () => {
  it('stands in for a failed call, with when it was read', async () => {
    let fail = false;
    const r = reader({ [P]: () => (fail ? { status: 503, body: {} } : { body: good }) });
    await r.answer(P, query);
    fail = true;
    r.at(NOW + 60_000);
    expect(await r.answer(P, query)).toEqual({ kind: 'cached', data: good, at: NOW, why: 'server' });
    // Another question has no such answer.
    expect(await r.answer(P, { ...query, date: '2026-11-16' })).toEqual({ kind: 'trouble', why: 'server' });
  });

  it('is gone after 24 hours', async () => {
    let fail = false;
    const r = reader({ [P]: () => (fail ? 'network' : { body: good }) });
    await r.answer(P, query);
    fail = true;
    r.at(NOW + CACHE_TTL_MS);
    expect((await r.answer(P, query)).kind).toBe('cached');
    r.at(NOW + CACHE_TTL_MS + 1);
    expect(await r.answer(P, query)).toEqual({ kind: 'trouble', why: 'jaringan' });
    expect(r.cache.size).toBe(0);
  });

  it('is never shared between accounts', async () => {
    const cache = new LastGood();
    const ok = fakeApi({ [P]: () => ({ body: good }) });
    const down = fakeApi({ [P]: () => ({ status: 500, body: {} }) });
    const make = (account: string, api: typeof ok) =>
      createReader({ apiUrl: 'https://api.example.test', token: 't', account, fetchImpl: api.impl, now: () => NOW, cache });
    await make('a', ok).answer(P, query);
    expect((await make('b', down).answer(P, query)).kind).toBe('trouble');
    expect((await make('a', down).answer(P, query)).kind).toBe('cached');
  });

  it('is not used for a 401 or a 403, whatever it holds', async () => {
    let status = 200;
    const r = reader({ [P]: () => ({ status, body: status === 200 ? good : {} }) });
    await r.answer(P, query);
    status = 403;
    expect(await r.answer(P, query)).toEqual({ kind: 'denied' });
    status = 401;
    expect(await r.answer(P, query)).toEqual({ kind: 'expired' });
  });

  it('keeps at most its size, dropping the oldest', () => {
    const c = new LastGood(2, 1000);
    c.set('a', 1, 0);
    c.set('b', 2, 0);
    c.set('c', 3, 0);
    expect([c.get('a', 0), c.get('b', 0)?.data, c.get('c', 0)?.data]).toEqual([null, 2, 3]);
    expect(c.size).toBe(2);
  });

  it('a read that works ends the outage', async () => {
    let fail = true;
    const r = reader({ [P]: () => (fail ? 'network' : { body: good }) });
    await r.answer(P, query);
    expect(outage.since).toBe(NOW);
    fail = false;
    await r.answer(P, query);
    expect(outage.since).toBeNull();
  });
});
