import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { decodeLogin, encodeLogin, newPkce } from '@/lib/auth/login';
import { fakeFetch, testSigner } from '@/lib/auth/test-tokens';

// next/headers and next/navigation only work inside a request; these stand in for them.
const h = vi.hoisted(() => {
  class Redirected extends Error {
    constructor(readonly to: string) {
      super(`redirect ${to}`);
    }
  }
  return { jar: new Map<string, string>(), sets: [] as Array<{ name: string; value: string; maxAge: number }>, Redirected };
});
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) => (h.jar.has(name) ? { name, value: h.jar.get(name) } : undefined),
    set: (name: string, value: string, options: { maxAge: number }) => {
      h.sets.push({ name, value, maxAge: options.maxAge });
    },
  }),
}));
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new h.Redirected(to);
  },
}));

const { submitCode } = await import('./actions');
const { requireSession } = await import('@/lib/auth/session');

const signer = testSigner();
const { verifier, state } = newPkce();
const code = newPkce().state;
let tokenAnswer: { status: number; body: unknown };
let fake: ReturnType<typeof fakeFetch>;

beforeEach(() => {
  vi.stubEnv('AI_WEB_URL', 'https://ai.example.test');
  vi.stubEnv('HYDROMART_WEB_URL', 'https://web.example.test');
  vi.stubEnv('HYDROMART_API_URL', 'https://api.example.test');
  h.jar.clear();
  h.sets.length = 0;
  tokenAnswer = { status: 200, body: { tokenType: 'Bearer', accessToken: signer.token(), expiresIn: 900 } };
  fake = fakeFetch({
    '/auth/api/v1/auth/jwks': () => ({ body: signer.jwks }),
    '/auth/api/v1/auth/handoff/token': () => tokenAnswer,
  });
  vi.stubGlobal('fetch', fake.impl);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

/** Where the call redirected to; fails the test if it returned instead. */
async function redirectOf(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
  } catch (error) {
    if (error instanceof h.Redirected) return error.to;
    throw error;
  }
  throw new Error('expected a redirect');
}

const form = (kode: string) => {
  const data = new FormData();
  data.set('kode', kode);
  return data;
};
const tokenCalls = () => fake.calls.filter((c) => c.url.endsWith('/handoff/token'));

describe('the authenticator step (submitCode)', () => {
  beforeEach(() => {
    h.jar.set('__Host-hm_ai_login', encodeLogin({ v: verifier, s: state, n: '/laporan', c: code }));
  });

  it('trades the kept code with the app code and lands where the person was going', async () => {
    tokenAnswer.body = { ...(tokenAnswer.body as object), secondFactorTicket: '1795043200.bmV3', secondFactorTicketExpiresIn: 43200 };
    expect(await redirectOf(() => submitCode({ error: null }, form('123 456')))).toBe('/laporan');
    expect(JSON.parse(String(tokenCalls()[0]?.init?.body))).toEqual({ code, codeVerifier: verifier, totp: '123456' });
    expect(h.sets.map((s) => [s.name, s.maxAge])).toEqual([
      ['__Host-hm_ai_login', 0],
      ['__Host-hm_ai_session', 900],
      ['__Host-hm_ai_reauth', 0],
      ['__Host-hm_ai_ticket', 43200],
    ]);
  });

  it('refuses a malformed code without spending the kept one', async () => {
    expect(await submitCode({ error: null }, form('12345'))).toEqual({
      error: 'Isi 6 angka dari aplikasi autentikator, atau satu kode pemulihan.',
    });
    expect(tokenCalls()).toHaveLength(0);
    expect(h.sets).toEqual([]);
  });

  it('starts over after a wrong code, because auth-service has spent the sign-in code', async () => {
    tokenAnswer = { status: 422, body: { code: 'AUTH_TOTP_INVALID' } };
    expect(await redirectOf(() => submitCode({ error: null }, form('000000')))).toBe(
      '/masuk/gagal?alasan=kode-salah&next=%2Flaporan',
    );
    expect(h.sets).toEqual([{ name: '__Host-hm_ai_login', value: '', maxAge: 0 }]);
  });

  it('sends the person back to the start when no code is waiting', async () => {
    h.jar.set('__Host-hm_ai_login', encodeLogin({ v: verifier, s: state, n: '/' }));
    expect(await redirectOf(() => submitCode({ error: null }, form('123456')))).toBe('/masuk/gagal?alasan=kedaluwarsa');
    expect(tokenCalls()).toHaveLength(0);
    expect(decodeLogin(h.jar.get('__Host-hm_ai_login'))?.c).toBeUndefined();
  });
});

describe('requireSession', () => {
  it('returns the person and the token for a session that verifies', async () => {
    const token = signer.token({ sub: 'staff-7', role: 'FINANCE' });
    h.jar.set('__Host-hm_ai_session', token);
    expect(await requireSession('/laporan')).toMatchObject({ sub: 'staff-7', role: 'FINANCE', token });
  });

  it('starts the sign-in again with no session, or one that ran out', async () => {
    expect(await redirectOf(() => requireSession('/laporan?x=1'))).toBe('/masuk?next=%2Flaporan%3Fx%3D1');
    h.jar.set('__Host-hm_ai_session', signer.token({ exp: Math.floor(Date.now() / 1000) - 1 }));
    expect(await redirectOf(() => requireSession('/'))).toBe('/masuk?next=%2F');
  });

  it('says the AI web is off, instead of looping, when no key is published', async () => {
    // A different API address gets a key store of its own, which has never seen a key.
    vi.stubEnv('HYDROMART_API_URL', 'https://api-off.example.test');
    vi.stubGlobal('fetch', fakeFetch({ '/auth/api/v1/auth/jwks': () => ({ body: { keys: [] } }) }).impl);
    h.jar.set('__Host-hm_ai_session', signer.token());
    expect(await redirectOf(() => requireSession('/laporan'))).toBe('/masuk/gagal?alasan=mati&next=%2Flaporan');
  });

  it('says the sign-in is not set up when an address is missing', async () => {
    vi.stubEnv('AI_WEB_URL', '');
    expect(await redirectOf(() => requireSession('/'))).toBe('/masuk/gagal?alasan=setelan');
  });
});
