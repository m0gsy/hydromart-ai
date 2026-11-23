import { describe, expect, it } from 'vitest';

import { fakeFetch, testSigner } from './test-tokens';
import { KeyStore, verifyAiToken } from './token';

const signer = testSigner();
const other = testSigner(signer.kid);
const NOW = Date.parse('2026-11-23T10:00:00Z');

describe('verifyAiToken', () => {
  it("returns the person's claims from a token auth-service signed for the AI web", () => {
    const claims = verifyAiToken(signer.token({ depotId: 'depot-9' }, {}, NOW), signer.keys, NOW);
    expect(claims).toEqual({ sub: 'staff-1', role: 'HEAD_OFFICE', depotId: 'depot-9', exp: NOW / 1000 + 900 });
  });

  it.each([
    ['another algorithm in the header', signer.token({}, { alg: 'HS256' }, NOW)],
    ['no kid', signer.token({}, { kid: undefined }, NOW)],
    ['a kid nobody published', signer.token({}, { kid: 'unknown' }, NOW)],
    ['a signature by another key under the same kid', other.token({}, {}, NOW)],
    ['another issuer', signer.token({ iss: 'someone-else' }, {}, NOW)],
    ["a machine account's audience", signer.token({ aud: 'hydromart-machine' }, {}, NOW)],
    ['two audiences', signer.token({ aud: ['hydromart-ai', 'hydromart-api'] }, {}, NOW)],
    ['an expiry that has passed', signer.token({ exp: NOW / 1000 }, {}, NOW)],
    ['no expiry', signer.token({ exp: undefined }, {}, NOW)],
    ['a not-before still ahead', signer.token({ nbf: NOW / 1000 + 60 }, {}, NOW)],
    ['no subject', signer.token({ sub: '' }, {}, NOW)],
    ['no role', signer.token({ role: undefined }, {}, NOW)],
  ])('refuses a token with %s', (_name, token) => {
    expect(verifyAiToken(token, signer.keys, NOW)).toBeNull();
  });

  it('refuses a token whose claims were changed after signing', () => {
    const [head, , sig] = signer.token({}, {}, NOW).split('.');
    const body = Buffer.from(JSON.stringify({ iss: 'hydromart-auth', aud: 'hydromart-ai', sub: 'staff-2', role: 'SUPER_ADMIN', exp: NOW / 1000 + 900 })).toString('base64url');
    expect(verifyAiToken(`${head}.${body}.${sig}`, signer.keys, NOW)).toBeNull();
  });

  it('refuses what is not a compact JWS at all', () => {
    for (const token of ['', 'a.b', 'a.b.c.d', 'not.json.here', `${signer.token({}, {}, NOW)}x`]) {
      expect(verifyAiToken(token, signer.keys, NOW)).toBeNull();
    }
  });
});

describe('KeyStore', () => {
  const url = 'https://api.example.test/auth/api/v1/auth/jwks';
  const clock = () => {
    let now = 0;
    return { now: () => now, advance: (ms: number) => (now += ms) };
  };

  it('reads the published keys and skips malformed ones', async () => {
    const fake = fakeFetch({
      '/auth/api/v1/auth/jwks': () => ({
        body: {
          keys: [
            signer.jwks.keys[0],
            { ...signer.jwks.keys[0], kid: 'wrong-curve', crv: 'P-384' },
            { ...signer.jwks.keys[0], kid: 'encryption', use: 'enc' },
            { ...signer.jwks.keys[0], kid: 'rsa', alg: 'RS256' },
            { ...signer.jwks.keys[0], kid: 'broken', x: 'nope' },
            'not a key',
          ],
        },
      }),
    });
    const store = new KeyStore(url, { fetchImpl: fake.impl });
    await store.refresh();
    expect([...store.current().keys()]).toEqual([signer.kid]);
    expect(fake.calls[0]?.init?.redirect).toBe('error');
  });

  it('holds no key at all when auth-service publishes an empty set (the kill switch)', async () => {
    let body: unknown = signer.jwks;
    const c = clock();
    const store = new KeyStore(url, { fetchImpl: fakeFetch({ '/auth/api/v1/auth/jwks': () => ({ body }) }).impl, now: c.now });
    await store.refresh();
    expect(store.current().size).toBe(1);
    body = { keys: [] };
    c.advance(30_000);
    await store.refresh();
    expect(store.current().size).toBe(0);
  });

  it('re-reads only every 30 seconds, and concurrent callers share one request', async () => {
    const c = clock();
    const fake = fakeFetch({ '/auth/api/v1/auth/jwks': () => ({ body: signer.jwks }) });
    const store = new KeyStore(url, { fetchImpl: fake.impl, now: c.now });
    await Promise.all([store.refresh(), store.refresh(), store.refresh()]);
    expect(fake.calls).toHaveLength(1);
    c.advance(29_999);
    await store.refresh();
    expect(fake.calls).toHaveLength(1);
    c.advance(1);
    await store.refresh();
    expect(fake.calls).toHaveLength(2);
  });

  it('keeps a set it cannot re-read for 60 seconds, then trusts nothing (fails closed)', async () => {
    const c = clock();
    let up = true;
    const fake = fakeFetch({ '/auth/api/v1/auth/jwks': () => (up ? { body: signer.jwks } : { status: 502, body: {} }) });
    const store = new KeyStore(url, { fetchImpl: fake.impl, now: c.now });
    await store.refresh();
    up = false;
    c.advance(30_000);
    await store.refresh();
    expect(store.current().size).toBe(1);
    c.advance(30_001);
    expect(store.current().size).toBe(0);
  });

  it('waits 5 seconds after a failed read before trying again', async () => {
    const c = clock();
    const calls: number[] = [];
    const store = new KeyStore(url, {
      fetchImpl: (async () => {
        calls.push(c.now());
        throw new Error('unreachable');
      }) as typeof fetch,
      now: c.now,
    });
    await store.refresh();
    c.advance(4_999);
    await store.refresh();
    c.advance(1);
    await store.refresh();
    expect(calls).toEqual([0, 5_000]);
    expect(store.current().size).toBe(0);
  });
});
