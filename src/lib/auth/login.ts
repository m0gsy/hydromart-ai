import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * AI-3c: what this browser keeps while it is away at hydromart-digital signing in. The PKCE
 * verifier and the state live in an HttpOnly cookie, never in a page: the code that comes back
 * is worth nothing without the verifier, and the state ties the callback to the browser that
 * started it, so a callback link someone else sends cannot sign this browser in as them.
 */

/** Time to get through hydromart-digital's own sign-in (an SMS code included) and back. */
export const LOGIN_MAX_AGE = 15 * 60;

/** 32 random bytes, base64url: what newPkce makes for both the verifier and the state. */
const RANDOM_43 = /^[A-Za-z0-9_-]{43}$/;
/** A handoff code: 43 base64url characters, as auth-service's HandoffTokenDto checks it. */
export const CODE = RANDOM_43;
const MAX_NEXT = 512;

export type Login = {
  /** The PKCE verifier. */
  v: string;
  /** The state sent out and expected back. */
  s: string;
  /** The page to open once signed in. */
  n: string;
  /** The code, kept for the authenticator step: auth-service holds it 60 seconds more. */
  c?: string;
};

/** A fresh PKCE S256 pair and state. */
export function newPkce(): { verifier: string; challenge: string; state: string } {
  const verifier = randomBytes(32).toString('base64url');
  return {
    verifier,
    challenge: createHash('sha256').update(verifier).digest('base64url'),
    state: randomBytes(32).toString('base64url'),
  };
}

export function encodeLogin(login: Login): string {
  return Buffer.from(JSON.stringify(login)).toString('base64url');
}

/** The cookie's contents, or null for anything this server did not write. */
export function decodeLogin(raw: string | undefined): Login | null {
  if (!raw || raw.length > 2048) return null;
  try {
    const v = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) as Record<string, unknown> | null;
    if (!v || typeof v !== 'object') return null;
    const { v: verifier, s: state, n: next, c: code } = v;
    if (typeof verifier !== 'string' || !RANDOM_43.test(verifier)) return null;
    if (typeof state !== 'string' || !RANDOM_43.test(state)) return null;
    if (typeof next !== 'string' || safeNext(next) !== next) return null;
    if (code === undefined) return { v: verifier, s: state, n: next };
    if (typeof code !== 'string' || !CODE.test(code)) return null;
    return { v: verifier, s: state, n: next, c: code };
  } catch {
    return null;
  }
}

/** Equal strings, compared in time that does not depend on where they differ. */
export function sameText(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/**
 * A page of this app to land on, or "/". Anything that could leave the origin (a scheme, a
 * host, "//", a backslash the URL parser reads as a slash) comes back as "/", and so does the
 * sign-in itself, which would only start again.
 */
export function safeNext(raw: string | null | undefined): string {
  if (!raw || raw.length > MAX_NEXT || !raw.startsWith('/')) return '/';
  const base = 'https://ai.invalid';
  let url: URL;
  try {
    url = new URL(raw, base);
  } catch {
    return '/';
  }
  if (url.origin !== base) return '/';
  // Dot segments can resolve to a path that starts "//" ("/.//evil.example"): as a Location
  // that is another host.
  if (url.pathname.startsWith('//')) return '/';
  if (url.pathname === '/masuk' || url.pathname.startsWith('/masuk/')) return '/';
  const path = `${url.pathname}${url.search}${url.hash}`;
  // Measured again after the parser's percent-encoding, which can triple the length: the login
  // cookie that carries this must stay small.
  return path.length > MAX_NEXT ? '/' : path;
}

/** How long a refused token may not start another sign-in (the read API answered 401 once). */
export const REAUTH_MAX_AGE = 60;

/** The cookies. Over https they carry __Host-: Secure, Path=/, and no other site may set them. */
export function cookieNames(secure: boolean): { login: string; session: string; ticket: string; reauth: string } {
  const name = (base: string) => (secure ? `__Host-${base}` : base);
  return { login: name('hm_ai_login'), session: name('hm_ai_session'), ticket: name('hm_ai_ticket'), reauth: name('hm_ai_reauth') };
}

/**
 * HttpOnly, so no script on any page can read a verifier, a token or a ticket. SameSite=Lax,
 * not Strict: the callback is a navigation that starts on hydromart-digital, and a Strict
 * cookie would not come with it. A max age of 0 deletes the cookie (with the same attributes,
 * or a __Host- cookie could not be deleted at all).
 */
export function cookieOptions(secure: boolean, maxAge: number) {
  return { httpOnly: true, secure, sameSite: 'lax' as const, path: '/', maxAge };
}
