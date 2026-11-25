import { describe, expect, it } from 'vitest';

import { readAuthConfig } from './config';
import { completeSignIn, exchange, failPath, parseFactor, reasonFor } from './handoff';
import { decodeLogin, newPkce, type Login } from './login';
import { fakeFetch, testSigner } from './test-tokens';

const API = 'https://api.example.test';
const TOKEN_PATH = '/auth/api/v1/auth/handoff/token';
const TICKET = '1795000000.c2lnbmF0dXJlLW9mLXRoZS10aWNrZXQ';
const signer = testSigner();
const code = newPkce().state;
const { verifier, state } = newPkce();
const login: Login = { v: verifier, s: state, n: '/laporan' };
const cfg = readAuthConfig({
  AI_WEB_URL: 'https://ai.example.test',
  HYDROMART_WEB_URL: 'https://web.example.test',
  HYDROMART_API_URL: API,
});
const answer = (status: number, body: unknown) => fakeFetch({ [TOKEN_PATH]: () => ({ status, body }) });
const issued = (extra: Record<string, unknown> = {}) => ({
  tokenType: 'Bearer',
  accessToken: signer.token(),
  expiresIn: 900,
  ...extra,
});

describe('exchange', () => {
  it('posts the code and verifier, never following a redirect, and sends only a well-formed ticket', async () => {
    const fake = answer(200, issued());
    await exchange(API, code, verifier, { secondFactorTicket: TICKET }, fake.impl);
    await exchange(API, code, verifier, { secondFactorTicket: 'x'.repeat(30) }, fake.impl);
    await exchange(API, code, verifier, { totp: '123456' }, fake.impl);
    expect(fake.calls.map((c) => c.url)).toEqual([`${API}${TOKEN_PATH}`, `${API}${TOKEN_PATH}`, `${API}${TOKEN_PATH}`]);
    expect(fake.calls[0]?.init).toMatchObject({ method: 'POST', redirect: 'error' });
    expect(fake.calls.map((c) => JSON.parse(String(c.init?.body)))).toEqual([
      { code, codeVerifier: verifier, secondFactorTicket: TICKET },
      { code, codeVerifier: verifier },
      { code, codeVerifier: verifier, totp: '123456' },
    ]);
  });

  it('returns the token, and the ticket when the authenticator step was passed', async () => {
    const plain = await exchange(API, code, verifier, {}, answer(200, issued()).impl);
    expect(plain).toMatchObject({ kind: 'ok', expiresIn: 900, ticket: null });
    const withTicket = await exchange(
      API,
      code,
      verifier,
      { totp: '123456' },
      answer(200, issued({ secondFactorTicket: TICKET, secondFactorTicketExpiresIn: 43200 })).impl,
    );
    expect(withTicket).toMatchObject({ kind: 'ok', ticket: { value: TICKET, expiresIn: 43200 } });
  });

  it('asks for the authenticator code when auth-service says so', async () => {
    const result = await exchange(API, code, verifier, {}, answer(401, { code: 'AUTH_TOTP_REQUIRED' }).impl);
    expect(result).toEqual({ kind: 'totp' });
  });

  it('treats a success without a usable token as a failure', async () => {
    for (const body of [{}, { tokenType: 'Bearer', accessToken: 'x' }, issued({ expiresIn: 0 }), null]) {
      expect(await exchange(API, code, verifier, {}, answer(200, body).impl)).toEqual({ kind: 'error', reason: 'gagal' });
    }
  });

  it('reports an unreachable auth-service, never throwing', async () => {
    const down = (async () => {
      throw new TypeError('fetch failed');
    }) as typeof fetch;
    expect(await exchange(API, code, verifier, {}, down)).toEqual({ kind: 'error', reason: 'tidak-terhubung' });
  });
});

describe('reasonFor', () => {
  it.each([
    [401, 'AUTH_TOTP_REQUIRED', 'totp'],
    [401, 'AUTH_HANDOFF_INVALID', 'kedaluwarsa'],
    [422, 'AUTH_TOTP_INVALID', 'kode-salah'],
    [429, 'AUTH_TOTP_LOCKED', 'terkunci'],
    [403, 'AUTH_TOTP_ENROLMENT_REQUIRED', 'pasang-autentikator'],
    [403, 'AUTH_HANDOFF_STAFF_ONLY', 'bukan-staf'],
    [403, 'AUTH_ACCOUNT_SUSPENDED', 'akun'],
    [429, 'TOO_MANY_REQUESTS', 'terlalu-sering'],
    [503, 'AUTH_EXTERNAL_ACCESS_OFF', 'mati'],
    [502, '', 'tidak-terhubung'],
    [400, 'VALIDATION_FAILED', 'gagal'],
  ])('%i %s reads as %s', (status, errorCode, expected) => {
    expect(reasonFor(status, errorCode)).toBe(expected);
  });
});

describe('parseFactor', () => {
  it('takes 6 digits as the app code and the 10-character form as a recovery code', () => {
    expect(parseFactor('123456')).toEqual({ totp: '123456' });
    expect(parseFactor(' 123 456 ')).toEqual({ totp: '123456' });
    expect(parseFactor('ABCDE-FGH23')).toEqual({ recoveryCode: 'ABCDE-FGH23' });
    expect(parseFactor('abcdefgh23')).toEqual({ recoveryCode: 'abcdefgh23' });
  });

  it('refuses anything else before auth-service can spend the code on it', () => {
    for (const raw of ['', '12345', '1234567', 'ABCDE-FGH18', 'kode', null, undefined]) {
      expect(parseFactor(raw)).toBeNull();
    }
  });
});

describe('failPath', () => {
  it('keeps the landing page unless it is the home page', () => {
    expect(failPath('kedaluwarsa')).toBe('/masuk/gagal?alasan=kedaluwarsa');
    expect(failPath('tautan', '/laporan?x=1')).toBe('/masuk/gagal?alasan=tautan&next=%2Flaporan%3Fx%3D1');
  });
});

describe('completeSignIn', () => {
  const keys = async () => signer.keys;

  it('keeps the session and the ticket, drops the login cookie, and goes where the person was going', async () => {
    const step = await completeSignIn(cfg, login, code, { totp: '123456' }, {
      fetchImpl: answer(200, issued({ secondFactorTicket: TICKET, secondFactorTicketExpiresIn: 43200 })).impl,
      keys,
    });
    expect(step.location).toBe('/laporan');
    expect(step.cookies).toEqual([
      { name: '__Host-hm_ai_login', value: '', maxAge: 0 },
      { name: '__Host-hm_ai_session', value: expect.any(String), maxAge: 900 },
      { name: '__Host-hm_ai_reauth', value: '', maxAge: 0 },
      { name: '__Host-hm_ai_ticket', value: TICKET, maxAge: 43200 },
    ]);
  });

  it('keeps the code in the login cookie and goes to the authenticator step', async () => {
    const step = await completeSignIn(cfg, login, code, {}, { fetchImpl: answer(401, { code: 'AUTH_TOTP_REQUIRED' }).impl, keys });
    expect(step.location).toBe('/masuk/kode');
    expect(step.cookies).toHaveLength(1);
    expect(decodeLogin(step.cookies[0]?.value)).toEqual({ ...login, c: code });
  });

  it('explains a refusal and drops the spent sign-in', async () => {
    const step = await completeSignIn(cfg, login, code, { totp: '000000' }, {
      fetchImpl: answer(422, { code: 'AUTH_TOTP_INVALID' }).impl,
      keys,
    });
    expect(step).toEqual({
      location: '/masuk/gagal?alasan=kode-salah&next=%2Flaporan',
      cookies: [{ name: '__Host-hm_ai_login', value: '', maxAge: 0 }],
    });
  });

  it('keeps no token it cannot verify, so no page sends the browser round the sign-in for ever', async () => {
    const stranger = testSigner('another-key');
    const signedElsewhere = answer(200, { tokenType: 'Bearer', accessToken: stranger.token(), expiresIn: 900 });
    const wrongKey = await completeSignIn(cfg, login, code, {}, { fetchImpl: signedElsewhere.impl, keys });
    expect(wrongKey.location).toBe('/masuk/gagal?alasan=token&next=%2Flaporan');
    expect(wrongKey.cookies.map((c) => c.name)).toEqual(['__Host-hm_ai_login']);
    const noKeys = await completeSignIn(cfg, login, code, {}, { fetchImpl: answer(200, issued()).impl, keys: async () => new Map() });
    expect(noKeys.location).toBe('/masuk/gagal?alasan=mati&next=%2Flaporan');
  });
});
