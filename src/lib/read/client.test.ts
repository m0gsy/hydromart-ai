import { describe, expect, it, vi } from 'vitest';

import { CACHE_TTL_MS, createReader, FRESH_TTL_MS, LastGood } from './client';
import { envelope, fakeApi, NOW, P } from './test-api';

const good = envelope({ metricId: 'P-01', value: 5 });
const ended = { period: { unit: 'day', from: '2026-11-17', to: '2026-11-17' } };
const query = { metric: 'P-01', period: 'day', date: '2026-11-17' };

function reader(routes: Parameters<typeof fakeApi>[0], over: Partial<Parameters<typeof createReader>[0]> = {}) {
  const api = fakeApi(routes);
  const cache = new LastGood();
  const fresh = new LastGood(500, FRESH_TTL_MS);
  let now = NOW;
  const r = createReader({
    apiUrl: 'https://api.example.test',
    token: 'tok',
    account: 'staff-1',
    fetchImpl: api.impl,
    now: () => now,
    cache,
    fresh,
    ...over,
  });
  return { ...r, api, cache, fresh, at: (t: number) => (now = t) };
}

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
  ] as const)('%i is trouble (%s) with nothing to fall back on', async (status, why) => {
    const r = reader({ [P]: () => ({ status, body: {} }) });
    expect(await r.answer(P, query)).toEqual({ kind: 'trouble', why });
    expect(r.api.calls).toHaveLength(1);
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
});

describe('what is remembered', () => {
  it('never a belum_ada: it does not replace the last good number', async () => {
    let body: unknown = good;
    let fail = false;
    const r = reader({ [P]: () => (fail ? { status: 503, body: {} } : { body }) });
    await r.answer(P, query);
    body = envelope({ metricId: 'P-01', status: 'belum_ada', reason: 'sumber mati' });
    expect((await r.answer(P, query)).kind).toBe('ok');
    fail = true;
    expect(await r.answer(P, query)).toMatchObject({ kind: 'cached', data: good });
  });

  it('never falls back on a 400 or a body it cannot read: that is shown as trouble and logged', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    let mode: 'ok' | '400' | 'junk' = 'ok';
    const r = reader({ [P]: () => (mode === '400' ? { status: 400, body: {} } : mode === 'junk' ? { body: { ...good, depots: [{ depotId: 5 }] } } : { body: good }) });
    await r.answer(P, query);
    mode = '400';
    expect(await r.answer(P, query)).toEqual({ kind: 'trouble', why: 'jawaban' });
    mode = 'junk';
    expect(await r.answer(P, query)).toEqual({ kind: 'trouble', why: 'jawaban' });
    expect(warn).toHaveBeenCalledTimes(2);
    warn.mockRestore();
  });

  it('is keyed by role and depot as well: a demoted person gets nothing older', async () => {
    const cache = new LastGood();
    const ok = fakeApi({ [P]: () => ({ body: good }) });
    const down = fakeApi({ [P]: () => ({ status: 500, body: {} }) });
    const make = (account: string, api: typeof ok) =>
      createReader({ apiUrl: 'https://api.example.test', token: 't', account, fetchImpl: api.impl, now: () => NOW, cache, fresh: new LastGood() });
    await make('s|HEAD_OFFICE|', ok).answer(P, query);
    expect((await make('s|DEPOT_HEAD|d1', down).answer(P, query)).kind).toBe('trouble');
  });
});

describe('fewer calls', () => {
  it('reuses a day that has ended for 5 minutes, then asks again', async () => {
    const past = envelope({ metricId: 'P-01', value: 5, ...ended });
    const r = reader({ [P]: () => ({ body: past }) });
    await r.answer(P, query);
    r.at(NOW + FRESH_TTL_MS - 1);
    expect(await r.answer(P, query)).toEqual({ kind: 'ok', data: past });
    expect(r.api.calls).toHaveLength(1);
    r.at(NOW + FRESH_TTL_MS + 1);
    await r.answer(P, query);
    expect(r.api.calls).toHaveLength(2);
  });

  it('never reuses today, a belum_ada, or another account', async () => {
    const today = envelope({ metricId: 'P-01', value: 5, period: { unit: 'day', from: '2026-11-18', to: '2026-11-18' } });
    const r = reader({ [P]: () => ({ body: today }) });
    await r.answer(P, query);
    await r.answer(P, query);
    expect(r.api.calls).toHaveLength(2);
    const none = reader({ [P]: () => ({ body: envelope({ metricId: 'P-01', status: 'belum_ada', reason: 'x', ...ended }) }) });
    await none.answer(P, query);
    await none.answer(P, query);
    expect(none.api.calls).toHaveLength(2);
  });

  it('shares one fetch between identical calls in flight', async () => {
    const r = reader({ [P]: () => ({ body: envelope({ metricId: 'P-01', value: 1, period: { unit: 'day', from: '2026-11-18', to: '2026-11-18' } }) }) });
    const [a, b, c] = await Promise.all([r.answer(P, query), r.answer(P, query), r.answer(P, query)]);
    expect(r.api.calls).toHaveLength(1);
    expect(a).toEqual(b);
    expect(b).toEqual(c);
    await r.answer(P, query);
    expect(r.api.calls).toHaveLength(2);
  });

  it('does not share an in-flight fetch between two tokens of one account', async () => {
    const api = fakeApi({ [P]: () => ({ body: envelope({ metricId: 'P-01', value: 1, period: { unit: 'day', from: '2026-11-18', to: '2026-11-18' } }) }) });
    const make = (tokenId: number) =>
      createReader({ apiUrl: 'https://api.example.test', token: 't', tokenId, account: 'a|R|', fetchImpl: api.impl, now: () => NOW, cache: new LastGood(), fresh: new LastGood() });
    await Promise.all([make(1).answer(P, query), make(2).answer(P, query)]);
    expect(api.calls).toHaveLength(2);
  });
});
