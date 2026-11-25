import { createHash } from 'node:crypto';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { POST as signOut } from '@/app/api/keluar/route';
import { GET as callback } from '@/app/masuk/callback/route';
import { GET as start } from '@/app/masuk/route';
import { GET as again } from '@/app/masuk/ulang/route';
import { decodeLogin, encodeLogin, newPkce } from '@/lib/auth/login';
import { fakeFetch, testSigner } from '@/lib/auth/test-tokens';

const AI = 'https://ai.example.test';
const signer = testSigner();
let tokenAnswer: { status: number; body: unknown };
let fake: ReturnType<typeof fakeFetch>;

beforeEach(() => {
  vi.stubEnv('AI_WEB_URL', AI);
  vi.stubEnv('HYDROMART_WEB_URL', 'https://web.example.test');
  vi.stubEnv('HYDROMART_API_URL', 'https://api.example.test');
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

/** Set-Cookie lines by cookie name. */
const setCookies = (res: Response) =>
  Object.fromEntries(res.headers.getSetCookie().map((line) => [line.slice(0, line.indexOf('=')), line]));
const cookieValue = (line: string | undefined) => line?.slice(line.indexOf('=') + 1, line.indexOf(';')) ?? '';
const tokenCalls = () => fake.calls.filter((c) => c.url.endsWith('/handoff/token'));

describe('GET /masuk', () => {
  it("sends the browser to hydromart-digital's /ai/masuk with a challenge whose verifier stays in an HttpOnly cookie", async () => {
    const res = await start(new NextRequest(`${AI}/masuk?next=%2Flaporan`));
    expect(res.status).toBe(303);
    expect(res.headers.get('referrer-policy')).toBe('strict-origin');
    const to = new URL(res.headers.get('location') ?? '');
    expect(`${to.origin}${to.pathname}`).toBe('https://web.example.test/ai/masuk');
    expect(to.searchParams.get('return')).toBe(`${AI}/masuk/callback`);

    const line = setCookies(res)['__Host-hm_ai_login'];
    expect(line?.split('; ')).toEqual(expect.arrayContaining(['Path=/', 'Max-Age=900', 'Secure', 'HttpOnly', 'SameSite=lax']));
    const login = decodeLogin(cookieValue(line));
    expect(login?.n).toBe('/laporan');
    expect(to.searchParams.get('state')).toBe(login?.s);
    expect(to.searchParams.get('challenge')).toBe(createHash('sha256').update(login?.v ?? '').digest('base64url'));
  });

  it('says the sign-in is not set up rather than sending anyone anywhere', async () => {
    vi.stubEnv('HYDROMART_WEB_URL', '');
    const res = await start(new NextRequest(`${AI}/masuk`, { headers: { host: 'evil.example' } }));
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('/masuk/gagal?alasan=setelan');
    expect(res.headers.getSetCookie()).toEqual([]);
  });
});

describe('GET /masuk/callback', () => {
  const { verifier, state } = newPkce();
  const code = newPkce().state;
  const arrive = (query: Record<string, string>, login = encodeLogin({ v: verifier, s: state, n: '/laporan' })) =>
    callback(
      new NextRequest(`${AI}/masuk/callback?${new URLSearchParams(query)}`, {
        headers: { cookie: `__Host-hm_ai_login=${login}; __Host-hm_ai_ticket=1795000000.bWFj` },
      }),
    );

  it('trades the code with its verifier and ticket, keeps the session, and strips the code from the address', async () => {
    tokenAnswer.body = { ...(tokenAnswer.body as object), secondFactorTicket: '1795043200.bmV3', secondFactorTicketExpiresIn: 43200 };
    const res = await arrive({ code, state });
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe(`${AI}/laporan`);
    expect(res.headers.get('referrer-policy')).toBe('no-referrer');
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(JSON.parse(String(tokenCalls()[0]?.init?.body))).toEqual({
      code,
      codeVerifier: verifier,
      secondFactorTicket: '1795000000.bWFj',
    });
    const cookies = setCookies(res);
    expect(cookies['__Host-hm_ai_session']?.split('; ')).toEqual(
      expect.arrayContaining(['Path=/', 'Max-Age=900', 'Secure', 'HttpOnly', 'SameSite=lax']),
    );
    expect(cookieValue(cookies['__Host-hm_ai_session'])).toBe((tokenAnswer.body as { accessToken: string }).accessToken);
    expect(cookieValue(cookies['__Host-hm_ai_ticket'])).toBe('1795043200.bmV3');
    expect(cookies['__Host-hm_ai_login']).toMatch(/Max-Age=0/);
  });

  it('trades nothing when the state is not the one this browser sent out', async () => {
    const res = await arrive({ code, state: newPkce().state });
    expect(res.headers.get('location')).toBe(`${AI}/masuk/gagal?alasan=tautan&next=%2Flaporan`);
    expect(tokenCalls()).toHaveLength(0);
    expect(res.headers.getSetCookie()).toEqual([]);
  });

  it('goes on without trading when another tab has finished signing in meanwhile', async () => {
    const res = await callback(
      new NextRequest(`${AI}/masuk/callback?${new URLSearchParams({ code, state: newPkce().state })}`, {
        headers: { cookie: `__Host-hm_ai_login=${encodeLogin({ v: verifier, s: state, n: '/laporan' })}; __Host-hm_ai_session=${signer.token()}` },
      }),
    );
    expect(res.headers.get('location')).toBe(`${AI}/laporan`);
    expect(tokenCalls()).toHaveLength(0);
    expect(res.headers.getSetCookie()).toEqual([]);
  });

  it('trades nothing without a sign-in under way, or with a code of the wrong shape', async () => {
    const lost = await arrive({ code, state }, '');
    expect(lost.headers.get('location')).toBe(`${AI}/masuk/gagal?alasan=tautan`);
    const odd = await arrive({ code: 'short', state });
    expect(odd.headers.get('location')).toBe(`${AI}/masuk/gagal?alasan=tautan&next=%2Flaporan`);
    expect(tokenCalls()).toHaveLength(0);
  });

  it('keeps the code for the authenticator step when auth-service asks for one', async () => {
    tokenAnswer = { status: 401, body: { code: 'AUTH_TOTP_REQUIRED' } };
    const res = await arrive({ code, state });
    expect(res.headers.get('location')).toBe(`${AI}/masuk/kode`);
    expect(decodeLogin(cookieValue(setCookies(res)['__Host-hm_ai_login']))).toEqual({ v: verifier, s: state, n: '/laporan', c: code });
  });
});

describe('POST /api/keluar', () => {
  it('clears the session, the ticket and any sign-in, then says so', async () => {
    const res = await signOut(new NextRequest(`${AI}/api/keluar`, { method: 'POST', headers: { 'sec-fetch-site': 'same-origin' } }));
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe(`${AI}/keluar`);
    const cookies = setCookies(res);
    for (const name of ['__Host-hm_ai_session', '__Host-hm_ai_ticket', '__Host-hm_ai_login', 'hm_ai_session', 'hm_ai_ticket', 'hm_ai_login']) {
      expect(cookies[name]).toMatch(/Max-Age=0/);
    }
  });

  it('refuses a form on another site', async () => {
    const res = await signOut(
      new NextRequest(`${AI}/api/keluar`, { method: 'POST', headers: { 'sec-fetch-site': 'cross-site', origin: 'https://evil.example' } }),
    );
    expect(res.status).toBe(403);
    expect(res.headers.getSetCookie()).toEqual([]);
  });
});

describe('GET /masuk/ulang (the read API refused a token that verified here)', () => {
  it('the first time signs in again and leaves a one-minute HttpOnly mark; the second goes to the failure page', async () => {
    const first = await again(new NextRequest(`${AI}/masuk/ulang?next=%2Fliga`));
    expect(first.status).toBe(303);
    expect(first.headers.get('location')).toBe('/masuk?next=%2Fliga');
    const line = setCookies(first)['__Host-hm_ai_reauth'];
    expect(line?.split('; ')).toEqual(expect.arrayContaining(['Max-Age=60', 'HttpOnly', 'Secure', 'Path=/']));

    const second = await again(new NextRequest(`${AI}/masuk/ulang?next=%2Fliga`, { headers: { cookie: '__Host-hm_ai_reauth=1' } }));
    expect(second.headers.get('location')).toBe('/masuk/gagal?alasan=mati&next=%2Fliga');
    expect(setCookies(second)['__Host-hm_ai_reauth']).toBeUndefined();
  });

  it('holds across a successful sign-in: 401, sign-in, 401 again inside the minute fails; after the minute it signs in again', async () => {
    const { verifier, state } = newPkce();
    const code = newPkce().state;
    // 1. the first 401: the mark is set and the browser goes to sign in
    const first = await again(new NextRequest(`${AI}/masuk/ulang?next=%2Fliga`));
    expect(first.headers.get('location')).toBe('/masuk?next=%2Fliga');
    // 2. the sign-in succeeds (the browser still holds the mark) and must not clear it
    const login = encodeLogin({ v: verifier, s: state, n: '/liga' });
    const back = await callback(
      new NextRequest(`${AI}/masuk/callback?${new URLSearchParams({ code, state })}`, {
        headers: { cookie: `__Host-hm_ai_login=${login}; __Host-hm_ai_reauth=1` },
      }),
    );
    expect(setCookies(back)['__Host-hm_ai_session']).toBeDefined();
    expect(setCookies(back)['__Host-hm_ai_reauth']).toBeUndefined();
    // 3. the API refuses the new token too, inside the minute: the failure page, not another round
    const second = await again(new NextRequest(`${AI}/masuk/ulang?next=%2Fliga`, { headers: { cookie: '__Host-hm_ai_reauth=1' } }));
    expect(second.headers.get('location')).toBe('/masuk/gagal?alasan=mati&next=%2Fliga');
    // 4. a minute later the mark is gone, so a new 401 signs in again
    const later = await again(new NextRequest(`${AI}/masuk/ulang?next=%2Fliga`));
    expect(later.headers.get('location')).toBe('/masuk?next=%2Fliga');
  });

  it('answers a router fetch plainly: no mark, no redirect, so the router falls back to a hard navigation', async () => {
    for (const header of ['rsc', 'next-router-state-tree', 'next-router-prefetch']) {
      const res = await again(new NextRequest(`${AI}/masuk/ulang?next=%2Fliga`, { headers: { [header]: '1' } }));
      expect(res.status).toBe(200);
      expect(res.headers.get('location')).toBeNull();
      expect(res.headers.get('content-type')).toBe('text/plain');
      expect(res.headers.getSetCookie()).toEqual([]);
    }
  });

  it('never sends the browser anywhere but a page of this app', async () => {
    const res = await again(new NextRequest(`${AI}/masuk/ulang?next=https%3A%2F%2Fevil.example`));
    expect(res.headers.get('location')).toBe('/masuk?next=%2F');
  });
});
