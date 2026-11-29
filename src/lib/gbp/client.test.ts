import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createGbpClient } from './client';
import { gbpConfig } from './config';
import type { FetchImpl } from './result';
import { createTokenSource } from './token';

const SECRET = 'SECRET-client-xyz';
const REFRESH = 'REFRESH-token-xyz';
const REVIEW_TEXT = 'Pelayanan bagus sekali kata Budi';
const json = (status: number, body: unknown, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers });
const tokenOk = () => json(200, { access_token: 'ACCESS-1', expires_in: 3600 });

type Step = (url: string, init: RequestInit) => Response | Promise<Response>;
/** A fetch that answers from a script, one step per call, and keeps what was asked. */
function script(steps: Step[]) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchImpl: FetchImpl = async (url, init) => {
    calls.push({ url, init });
    const step = steps[calls.length - 1];
    if (!step) throw new Error('unexpected call');
    return step(url, init);
  };
  return { calls, fetchImpl };
}
const setup = (steps: Step[], now = () => 1_000_000) => {
  const s = script(steps);
  const tokens = createTokenSource({ clientId: 'cid', clientSecret: SECRET, refreshToken: REFRESH, fetchImpl: s.fetchImpl, now });
  return { ...s, client: createGbpClient({ tokens, accountId: '1234', fetchImpl: s.fetchImpl }) };
};

describe('gbp adapter', () => {
  let out: string[];
  beforeEach(() => {
    out = [];
    for (const m of ['log', 'info', 'warn', 'error', 'debug'] as const) vi.spyOn(console, m).mockImplementation((...a: unknown[]) => void out.push(a.map(String).join(' ')));
  });
  afterEach(() => vi.restoreAllMocks());

  it('reads reviews: stars, text and times, never the reviewer', async () => {
    const { client, calls } = setup([
      tokenOk,
      () => json(200, { reviews: [{ name: 'accounts/1234/locations/55/reviews/r1', reviewer: { displayName: 'Budi' }, starRating: 'FOUR', comment: REVIEW_TEXT, createTime: '2026-11-01T01:00:00Z', updateTime: '2026-11-01T01:00:00Z', reviewReply: { comment: 'x' } }, { name: 'bad', starRating: 'NONE' }], nextPageToken: 'p2' }),
    ]);
    const r = await client.listReviews('locations/55');
    expect(r).toEqual({ ok: true, data: { reviews: [{ name: 'accounts/1234/locations/55/reviews/r1', rating: 4, comment: REVIEW_TEXT, createTime: '2026-11-01T01:00:00Z', updateTime: '2026-11-01T01:00:00Z', hasReply: true, replyComment: 'x' }], nextPageToken: 'p2' } });
    expect(calls[1]!.url).toBe('https://mybusiness.googleapis.com/v4/accounts/1234/locations/55/reviews?pageSize=50');
    expect(calls[1]!.init.redirect).toBe('manual');
    expect((calls[1]!.init.headers as Record<string, string>).authorization).toBe('Bearer ACCESS-1');
  });

  it('lists locations and posts and replies with the fixed shapes', async () => {
    const { client, calls } = setup([
      tokenOk,
      () => json(200, { locations: [{ name: 'locations/55', title: 'Depot A', metadata: { hasVoiceOfMerchant: true } }, { name: '../evil', title: 'x' }] }),
      () => json(200, { name: 'accounts/1234/locations/55/localPosts/9', searchUrl: 'https://g.co/p/9' }),
      () => json(200, {}),
    ]);
    expect(await client.listLocations()).toEqual({ ok: true, data: [{ name: 'locations/55', title: 'Depot A', verified: true }] });
    expect(await client.createLocalPost('locations/55', { summary: 'Halo', ctaUrl: 'https://example.test/x' })).toEqual({ ok: true, data: { name: 'accounts/1234/locations/55/localPosts/9', searchUrl: 'https://g.co/p/9' } });
    expect(JSON.parse(calls[2]!.init.body as string)).toEqual({ languageCode: 'id', topicType: 'STANDARD', summary: 'Halo', callToAction: { actionType: 'LEARN_MORE', url: 'https://example.test/x' } });
    expect(await client.putReply('accounts/1234/locations/55/reviews/r1', 'Terima kasih')).toEqual({ ok: true, data: null });
    expect(calls[3]!.init.method).toBe('PUT');
  });

  it('reads one review by name, with whether it has a reply, and refuses a bad name or answer', async () => {
    const { client, calls } = setup([tokenOk, () => json(200, { name: 'accounts/1234/locations/55/reviews/r1', starRating: 'TWO', comment: REVIEW_TEXT, createTime: 'a', updateTime: 'b', reviewReply: { comment: 'x' } }), () => json(200, {})]);
    expect(await client.getReview('accounts/1234/locations/55/reviews/r1')).toEqual({ ok: true, data: { name: 'accounts/1234/locations/55/reviews/r1', rating: 2, comment: REVIEW_TEXT, createTime: 'a', updateTime: 'b', hasReply: true, replyComment: 'x' } });
    expect(calls[1]!.url).toContain('/accounts/1234/locations/55/reviews/r1');
    expect(await client.getReview('accounts/1234/locations/55/reviews/r1')).toMatchObject({ ok: false, code: 'BAD_RESPONSE' });
    expect(await client.getReview('accounts/1/locations/2/reviews/3/../x')).toMatchObject({ ok: false, code: 'BAD_INPUT' });
    expect(out.join(' ')).not.toContain(REVIEW_TEXT);
  });

  it('refuses a location or review name that could change the path, without calling Google', async () => {
    const { client, calls } = setup([]);
    expect(await client.listReviews('locations/55/../../x')).toMatchObject({ ok: false, permanent: true, code: 'BAD_INPUT' });
    expect(await client.putReply('accounts/1/locations/2/reviews/3/../x', 'a')).toMatchObject({ ok: false, code: 'BAD_INPUT' });
    expect(calls).toHaveLength(0);
  });

  it.each([400, 403, 404])('%i is permanent and carries Google status string', async (status) => {
    const { client } = setup([tokenOk, () => json(status, { error: { status: 'PERMISSION_DENIED', message: REVIEW_TEXT } })]);
    expect(await client.listReviews('locations/55')).toEqual({ ok: false, permanent: true, status, code: 'PERMISSION_DENIED' });
  });

  it('refreshes once after a 401, then succeeds', async () => {
    const { client, calls } = setup([tokenOk, () => json(401, {}), () => json(200, { access_token: 'ACCESS-2', expires_in: 3600 }), () => json(200, { reviews: [] })]);
    expect(await client.listReviews('locations/55')).toEqual({ ok: true, data: { reviews: [] } });
    expect((calls[3]!.init.headers as Record<string, string>).authorization).toBe('Bearer ACCESS-2');
  });

  it('a second 401 is permanent', async () => {
    const { client, calls } = setup([tokenOk, () => json(401, {}), tokenOk, () => json(401, { error: { status: 'UNAUTHENTICATED' } })]);
    expect(await client.listReviews('locations/55')).toEqual({ ok: false, permanent: true, status: 401, code: 'UNAUTHENTICATED' });
    expect(calls).toHaveLength(4);
  });

  it('429 and 5xx are retryable, Retry-After honoured (capped at an hour)', async () => {
    const a = setup([tokenOk, () => json(429, {}, { 'retry-after': '120' })]);
    expect(await a.client.listLocations()).toEqual({ ok: false, permanent: false, status: 429, code: 'HTTP_429', retryAfterMs: 120_000 });
    const b = setup([tokenOk, () => json(503, {}, { 'retry-after': '99999' })]);
    expect(await b.client.listLocations()).toMatchObject({ ok: false, permanent: false, status: 503, retryAfterMs: 3_600_000 });
  });

  it('a network error and a timeout are retryable; a redirect is never followed', async () => {
    const net = setup([tokenOk, () => Promise.reject(new TypeError(`fetch failed ${SECRET}`))]);
    expect(await net.client.listLocations()).toEqual({ ok: false, permanent: false, status: 0, code: 'NETWORK' });
    const slow = setup([tokenOk, () => Promise.reject(Object.assign(new Error('x'), { name: 'TimeoutError' }))]);
    expect(await slow.client.listLocations()).toMatchObject({ ok: false, permanent: false, code: 'TIMEOUT' });
    const redir = setup([tokenOk, () => new Response(null, { status: 302, headers: { location: 'https://evil.test/' } })]);
    expect(await redir.client.listLocations()).toMatchObject({ ok: false, permanent: true, code: 'REDIRECT' });
  });

  it('puts a signal with a timeout on every call', async () => {
    const { client, calls } = setup([tokenOk, () => json(200, { locations: [] })]);
    await client.listLocations();
    expect(calls.every((c) => c.init.signal instanceof AbortSignal)).toBe(true);
  });

  it('keeps no secret, token or review text in any log line or result, on every failure path', async () => {
    const hostile = { error: { status: 'INTERNAL', message: `${SECRET} ${REFRESH} ${REVIEW_TEXT} ACCESS-1` } };
    const runs = [
      setup([() => json(400, { error: 'invalid_grant', error_description: `${SECRET} ${REFRESH}` })]),
      setup([() => json(200, 'not an object')]),
      setup([tokenOk, () => json(500, hostile)]),
      setup([tokenOk, () => json(403, hostile)]),
      setup([tokenOk, () => json(401, hostile), tokenOk, () => json(401, hostile)]),
      setup([tokenOk, () => Promise.reject(new Error(`${SECRET} ${REFRESH} ${REVIEW_TEXT}`))]),
      setup([tokenOk, () => new Response('{broken', { status: 200 })]),
    ];
    const results = [];
    for (const r of runs) results.push(await r.client.listReviews('locations/55'));
    const seen = JSON.stringify(results) + out.join('\n');
    for (const secret of [SECRET, REFRESH, REVIEW_TEXT, 'ACCESS-1', 'Budi']) expect(seen).not.toContain(secret);
    expect(out.length).toBeGreaterThan(0);
    for (const line of out) expect(line).toMatch(/^gbp: [a-z]+ \d+ [A-Z0-9_]+$/);
  });

  it('caches the access token and asks again after it ends, with the refresh token in the body only', async () => {
    let now = 1_000_000;
    const { client, calls } = setup([tokenOk, () => json(200, { locations: [] }), () => json(200, { locations: [] }), () => json(200, { access_token: 'ACCESS-3', expires_in: 3600 }), () => json(200, { locations: [] })], () => now);
    await client.listLocations();
    await client.listLocations();
    expect(calls.filter((c) => c.url.startsWith('https://oauth2.googleapis.com/token'))).toHaveLength(1);
    now += 3_600_000;
    await client.listLocations();
    const tokenCalls = calls.filter((c) => c.url.startsWith('https://oauth2.googleapis.com/token'));
    expect(tokenCalls).toHaveLength(2);
    expect(String(tokenCalls[0]!.init.body)).toContain('grant_type=refresh_token');
    expect(calls.filter((c) => !c.url.startsWith('https://oauth2.googleapis.com/')).every((c) => !c.url.includes(REFRESH))).toBe(true);
  });

  it('an over-1 MB body is a permanent bad answer', async () => {
    const { client } = setup([tokenOk, () => new Response('x'.repeat(1_000_001), { status: 200 })]);
    expect(await client.listLocations()).toMatchObject({ ok: false, permanent: true, code: 'BAD_RESPONSE' });
  });

  it('latches a refused refresh token for 10 minutes, then asks again', async () => {
    let now = 1_000_000;
    const { client, calls } = setup([() => json(400, { error: 'invalid_grant' }), tokenOk, () => json(200, { locations: [] })], () => now);
    expect(await client.listLocations()).toMatchObject({ ok: false, permanent: true, status: 400 });
    expect(await client.listLocations()).toMatchObject({ ok: false, permanent: true, status: 400 });
    expect(calls).toHaveLength(1);
    now += 10 * 60_000 + 1;
    expect(await client.listLocations()).toEqual({ ok: true, data: [] });
    expect(calls).toHaveLength(3);
  });

  it('a revoked refresh token (invalid_grant) is permanent and calls nothing else', async () => {
    const { client, calls } = setup([() => json(400, { error: 'invalid_grant' })]);
    expect(await client.listLocations()).toMatchObject({ ok: false, permanent: true, status: 400 });
    expect(calls).toHaveLength(1);
  });
});

describe('gbpConfig', () => {
  it('is off when blank and lists only names when keys are missing', () => {
    expect(gbpConfig({})).toMatchObject({ enabled: false, ready: false, missing: [] });
    expect(gbpConfig({ GBP_ENABLED: 'true', GBP_CLIENT_ID: 'a', GBP_CLIENT_SECRET: 'b' })).toMatchObject({ enabled: true, ready: false, missing: ['GBP_REFRESH_TOKEN', 'GBP_ACCOUNT_ID'] });
    expect(gbpConfig({ GBP_ENABLED: '1', GBP_CLIENT_ID: 'a', GBP_CLIENT_SECRET: 'b', GBP_REFRESH_TOKEN: 'c', GBP_ACCOUNT_ID: ' 9 ' })).toMatchObject({ ready: true, accountId: '9' });
    expect(gbpConfig({ GBP_CLIENT_ID: 'a', GBP_CLIENT_SECRET: 'b', GBP_REFRESH_TOKEN: 'c', GBP_ACCOUNT_ID: '9' }).enabled).toBe(false);
  });
});
