import type { KeyObject } from 'node:crypto';

import type { AuthConfig } from './config';
import { cookieNames, encodeLogin, LOGIN_MAX_AGE, type Login } from './login';
import { currentKeys, verifyAiToken } from './token';

/**
 * AI-3c: trading the one-time code for a session (hydromart-digital's contracts/ai-v1
 * auth.openapi.json, POST /auth/api/v1/auth/handoff/token), and what to show when it fails.
 */

/** Why a sign-in stopped: the key of the explanation on /masuk/gagal. */
export const REASONS = [
  'setelan',
  'tautan',
  'kedaluwarsa',
  'kode-salah',
  'terkunci',
  'pasang-autentikator',
  'bukan-staf',
  'akun',
  'mati',
  'token',
  'tidak-terhubung',
  'terlalu-sering',
  'gagal',
] as const;
export type Reason = (typeof REASONS)[number];

/** The second factor, when the person's role needs one (HD-4). */
export type Factor = { secondFactorTicket?: string; totp?: string; recoveryCode?: string };

type Exchange =
  | { kind: 'ok'; accessToken: string; expiresIn: number; ticket: { value: string; expiresIn: number } | null }
  | { kind: 'totp' }
  | { kind: 'error'; reason: Reason };

/** What auth-service's signTicket writes: the expiry, a dot, the MAC. */
const TICKET = /^[0-9]+[.][A-Za-z0-9_-]+$/;
const RECOVERY = /^[A-Za-z2-7]{5}-?[A-Za-z2-7]{5}$/;
const TIMEOUT_MS = 10_000;

const isTicket = (value: unknown): value is string =>
  typeof value === 'string' && value.length <= 100 && TICKET.test(value);

/** auth-service's refusal, as the page that explains it (or the authenticator step). */
export function reasonFor(status: number, code: string): Reason | 'totp' {
  switch (code) {
    case 'AUTH_TOTP_REQUIRED':
      return 'totp';
    case 'AUTH_HANDOFF_INVALID':
      return 'kedaluwarsa';
    case 'AUTH_TOTP_INVALID':
      return 'kode-salah';
    case 'AUTH_TOTP_LOCKED':
      return 'terkunci';
    case 'AUTH_TOTP_ENROLMENT_REQUIRED':
      return 'pasang-autentikator';
    case 'AUTH_HANDOFF_STAFF_ONLY':
      return 'bukan-staf';
  }
  // A suspended or closed account (the account checks answer 403 under their own codes).
  if (status === 403) return 'akun';
  if (status === 429) return 'terlalu-sering';
  // AI and machine access, or the authenticator step, switched off.
  if (status === 503) return 'mati';
  if (status >= 500) return 'tidak-terhubung';
  return 'gagal';
}

/** One call to handoff/token. Never throws. */
export async function exchange(
  apiUrl: string,
  code: string,
  codeVerifier: string,
  factor: Factor,
  fetchImpl: typeof fetch = (input, init) => fetch(input, init),
): Promise<Exchange> {
  const body: Record<string, string> = { code, codeVerifier };
  if (factor.totp) body.totp = factor.totp;
  if (factor.recoveryCode) body.recoveryCode = factor.recoveryCode;
  // A ticket this server did not keep as auth-service wrote it is left out rather than sent to
  // be refused: one bad cookie would otherwise fail every sign-in in this browser for 12 hours.
  if (isTicket(factor.secondFactorTicket)) body.secondFactorTicket = factor.secondFactorTicket;

  let res: Response;
  try {
    res = await fetchImpl(`${apiUrl}/auth/api/v1/auth/handoff/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify(body),
      cache: 'no-store',
      // A redirect here is a wrong address, and the code and verifier would follow it.
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    return { kind: 'error', reason: 'tidak-terhubung' };
  }
  const json = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (!res.ok) {
    const reason = reasonFor(res.status, typeof json?.code === 'string' ? json.code : '');
    return reason === 'totp' ? { kind: 'totp' } : { kind: 'error', reason };
  }
  const { tokenType, accessToken, expiresIn, secondFactorTicket, secondFactorTicketExpiresIn } = json ?? {};
  if (tokenType !== 'Bearer' || typeof accessToken !== 'string' || typeof expiresIn !== 'number' || !(expiresIn >= 1)) {
    return { kind: 'error', reason: 'gagal' };
  }
  const ticket =
    isTicket(secondFactorTicket) && typeof secondFactorTicketExpiresIn === 'number' && secondFactorTicketExpiresIn >= 1
      ? { value: secondFactorTicket, expiresIn: Math.floor(secondFactorTicketExpiresIn) }
      : null;
  return { kind: 'ok', accessToken, expiresIn: Math.floor(expiresIn), ticket };
}

/** What the person typed on the authenticator step, or null when it is neither kind of code. */
export function parseFactor(raw: unknown): Factor | null {
  if (typeof raw !== 'string') return null;
  const text = raw.trim().replaceAll(' ', '');
  if (/^[0-9]{6}$/.test(text)) return { totp: text };
  if (RECOVERY.test(text)) return { recoveryCode: text };
  return null;
}

/** The page that explains a failed sign-in, keeping where the person was going. */
export function failPath(reason: Reason, next = '/'): string {
  const query = new URLSearchParams({ alasan: reason });
  if (next !== '/') query.set('next', next);
  return `/masuk/gagal?${query}`;
}

export type CookieWrite = { name: string; value: string; maxAge: number };
/** Where to send the browser, and the cookies to set on the way (max age 0 deletes). */
export type Step = { location: string; cookies: CookieWrite[] };

export type SignInDeps = {
  fetchImpl?: typeof fetch;
  keys?: (apiUrl: string) => Promise<ReadonlyMap<string, KeyObject>>;
  now?: () => number;
};

/**
 * Trades the code for a session. The token is verified before it is kept: a token this server
 * cannot verify (keys not readable, a clock far off) would otherwise be a session every page
 * refuses, and every page would send the browser round the sign-in again, for ever.
 */
export async function completeSignIn(
  cfg: AuthConfig,
  login: Login,
  code: string,
  factor: Factor,
  deps: SignInDeps = {},
): Promise<Step> {
  const names = cookieNames(cfg.secure);
  const result = await exchange(cfg.apiUrl, code, login.v, factor, deps.fetchImpl);
  if (result.kind === 'totp') {
    // auth-service keeps the code 60 seconds more, once, for the code from the person's app.
    return {
      location: '/masuk/kode',
      cookies: [{ name: names.login, value: encodeLogin({ ...login, c: code }), maxAge: LOGIN_MAX_AGE }],
    };
  }
  // Spent whatever happened next: auth-service forgets a code at its first use.
  const spent: CookieWrite = { name: names.login, value: '', maxAge: 0 };
  if (result.kind === 'error') {
    if (result.reason === 'tidak-terhubung' || result.reason === 'gagal' || result.reason === 'mati') {
      console.warn(`sign-in: handoff/token refused or unreachable (${result.reason})`);
    }
    return { location: failPath(result.reason, login.n), cookies: [spent] };
  }
  const keys = await (deps.keys ?? currentKeys)(cfg.apiUrl);
  if (!verifyAiToken(result.accessToken, keys, deps.now?.())) {
    const reason: Reason = keys.size === 0 ? 'mati' : 'token';
    console.warn(`sign-in: the token from handoff/token does not verify (${reason})`);
    return { location: failPath(reason, login.n), cookies: [spent] };
  }
  // The 401 guard (hm_ai_reauth) is left to run out its minute: clearing it here would let a
  // token the read API keeps refusing go round the sign-in for ever.
  const cookies: CookieWrite[] = [spent, { name: names.session, value: result.accessToken, maxAge: result.expiresIn }];
  // The ticket spares the authenticator step for 12 hours, in this browser only: kept beside
  // the session rather than per person on this server, so another browser of the same person
  // still asks for the code.
  if (result.ticket) cookies.push({ name: names.ticket, value: result.ticket.value, maxAge: result.ticket.expiresIn });
  return { location: login.n, cookies };
}
