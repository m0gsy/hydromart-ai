import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';

import { readAuthConfig } from './config';
import { cookieNames, cookieOptions, decodeLogin, encodeLogin, newPkce, safeNext, sameText } from './login';

const BACKSLASH = String.fromCharCode(92);

describe('newPkce', () => {
  it('makes an S256 challenge from a 43-character verifier, and a state of its own', () => {
    const a = newPkce();
    const b = newPkce();
    expect(a.verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(a.state).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(a.challenge).toBe(createHash('sha256').update(a.verifier).digest('base64url'));
    expect(new Set([a.verifier, a.state, b.verifier, b.state]).size).toBe(4);
  });
});

describe('the login cookie', () => {
  const { verifier, state } = newPkce();
  const code = newPkce().state;

  it('reads back what was written, with and without a code', () => {
    expect(decodeLogin(encodeLogin({ v: verifier, s: state, n: '/laporan?x=1' }))).toEqual({ v: verifier, s: state, n: '/laporan?x=1' });
    expect(decodeLogin(encodeLogin({ v: verifier, s: state, n: '/', c: code }))).toEqual({ v: verifier, s: state, n: '/', c: code });
  });

  it.each([
    ['nothing', undefined],
    ['not base64 JSON', 'nonsense'],
    ['a short verifier', encodeLogin({ v: 'short', s: state, n: '/' })],
    ['a state of the wrong shape', encodeLogin({ v: verifier, s: 'a b', n: '/' })],
    ['a landing page on another site', encodeLogin({ v: verifier, s: state, n: '//evil.example' })],
    ['a code of the wrong shape', encodeLogin({ v: verifier, s: state, n: '/', c: 'x' })],
    ['an oversized value', 'a'.repeat(4096)],
  ])('is refused when it holds %s', (_name, raw) => {
    expect(decodeLogin(raw)).toBeNull();
  });
});

describe('safeNext', () => {
  it.each([
    ['/', '/'],
    ['/laporan?depot=1#ringkas', '/laporan?depot=1#ringkas'],
    ['/masukan', '/masukan'],
  ])('keeps %s', (raw, expected) => {
    expect(safeNext(raw)).toBe(expected);
  });

  it.each([
    ['nothing', null],
    ['a path without a slash', 'laporan'],
    ['another site', 'https://evil.example/'],
    ['a scheme-relative address', '//evil.example/path'],
    ['a backslash the parser reads as a slash', `/${BACKSLASH}evil.example`],
    ['a tab hiding a second slash', '/\t/evil.example'],
    ['the sign-in itself', '/masuk?next=/'],
    ['a page of the sign-in', '/masuk/kode'],
    ['an oversized path', `/${'a'.repeat(600)}`],
    ['a dot segment that leaves "//"', '/.//evil.example'],
    ['a parent segment that leaves "//"', '/a/..//evil.example'],
    ['an encoded parent segment that leaves "//"', '/%2e%2e//evil.example'],
    ['a path the percent-encoding makes too long', `/${'é'.repeat(200)}`],
  ])('sends %s to "/"', (_name, raw) => {
    expect(safeNext(raw)).toBe('/');
  });

  it('gives back what it gives back: its answer is a fixed point', () => {
    for (const raw of ['/laporan?depot=1#ringkas', '/a b', '/x/./y/../z', `/${'é'.repeat(50)}`, '/.//evil.example']) {
      const once = safeNext(raw);
      expect(safeNext(once)).toBe(once);
    }
  });
});

describe('sameText', () => {
  it('is true only for the same string', () => {
    expect(sameText('abc', 'abc')).toBe(true);
    expect(sameText('abc', 'abd')).toBe(false);
    expect(sameText('abc', 'abcd')).toBe(false);
  });
});

describe('cookies', () => {
  it('carry __Host- and Secure over https, and are HttpOnly and SameSite=Lax at path / either way', () => {
    expect(cookieNames(true)).toEqual({ login: '__Host-hm_ai_login', session: '__Host-hm_ai_session', ticket: '__Host-hm_ai_ticket', reauth: '__Host-hm_ai_reauth' });
    expect(cookieNames(false).session).toBe('hm_ai_session');
    expect(cookieOptions(true, 900)).toEqual({ httpOnly: true, secure: true, sameSite: 'lax', path: '/', maxAge: 900 });
    expect(cookieOptions(false, 0)).toMatchObject({ secure: false, maxAge: 0 });
  });
});

describe('readAuthConfig', () => {
  const env = {
    AI_WEB_URL: 'https://AI.example.test',
    HYDROMART_WEB_URL: 'https://web.example.test/',
    HYDROMART_API_URL: 'https://api.example.test',
  };

  it("derives the return address hydromart-digital's AI_WEB_RETURN_URL must equal", () => {
    expect(readAuthConfig(env)).toEqual({
      aiWebOrigin: 'https://ai.example.test',
      returnUrl: 'https://ai.example.test/masuk/callback',
      webOrigin: 'https://web.example.test',
      apiUrl: 'https://api.example.test',
      secure: true,
    });
  });

  it('allows http for localhost only, and then sets no Secure cookie', () => {
    const local = readAuthConfig({ ...env, AI_WEB_URL: 'http://localhost:3000', HYDROMART_API_URL: 'http://127.0.0.1:8080' });
    expect(local.secure).toBe(false);
    expect(local.returnUrl).toBe('http://localhost:3000/masuk/callback');
  });

  it.each([
    ['AI_WEB_URL', { AI_WEB_URL: undefined }, /AI_WEB_URL is not set/],
    ['HYDROMART_WEB_URL', { HYDROMART_WEB_URL: 'not a url' }, /HYDROMART_WEB_URL is not a URL/],
    ['HYDROMART_API_URL', { HYDROMART_API_URL: 'http://api.example.test' }, /HYDROMART_API_URL must be https/],
    ['AI_WEB_URL', { AI_WEB_URL: 'https://ai.example.test/app' }, /AI_WEB_URL must be an origin/],
    ['AI_WEB_URL', { AI_WEB_URL: 'https://ai.example.test/?x=1' }, /AI_WEB_URL must be an origin/],
    ['HYDROMART_WEB_URL', { HYDROMART_WEB_URL: 'https://user:pw@web.example.test' }, /HYDROMART_WEB_URL must be an origin/],
  ])('refuses an unsafe %s', (_name, over, message) => {
    expect(() => readAuthConfig({ ...env, ...over })).toThrow(message);
  });
});
