/**
 * AI-20: the OAuth 2.0 refresh-token flow (scope business.manage). GBP is called with the user credential of an
 * account that manages the locations; a service account is not the supported route. The refresh token lives in
 * env only; the access token is kept in memory, never stored and never logged. Fixed host, 10 s timeout.
 */
import { type FetchImpl, type GbpFailure, failureOf, logFailure, readJson, send } from './result';

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
/** Renew a minute before Google says the token ends. */
const MARGIN_MS = 60_000;
/** A refused client or refresh token is not asked about again for this long. */
const LATCH_MS = 10 * 60_000;

export type TokenSource = {
  /** `fresh` drops the cached token first (after a 401). */
  get: (fresh?: boolean) => Promise<{ ok: true; token: string } | GbpFailure>;
};

export function createTokenSource(opts: { clientId: string; clientSecret: string; refreshToken: string; fetchImpl?: FetchImpl; now?: () => number }): TokenSource {
  const fetchImpl: FetchImpl = opts.fetchImpl ?? ((url, init) => fetch(url, init));
  const now = opts.now ?? Date.now;
  let cached: { token: string; until: number } | null = null;
  let latched: { failure: GbpFailure; until: number } | null = null;

  return {
    async get(fresh = false) {
      if (!fresh && cached && now() < cached.until) return { ok: true, token: cached.token };
      if (latched && now() < latched.until) return latched.failure;
      latched = null;
      cached = null;
      const body = new URLSearchParams({ grant_type: 'refresh_token', client_id: opts.clientId, client_secret: opts.clientSecret, refresh_token: opts.refreshToken });
      const res = await send(fetchImpl, TOKEN_URL, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: body.toString() });
      if (!(res instanceof Response)) {
        logFailure('token', res);
        return res;
      }
      if (!res.ok) {
        const f = await failureOf(res);
        // A refused refresh token (invalid_grant, 400) will not get better by asking again.
        logFailure('token', f);
        if (f.permanent && (f.status === 400 || f.status === 401)) latched = { failure: f, until: now() + LATCH_MS };
        return f;
      }
      let parsed: { access_token?: unknown; expires_in?: unknown } = {};
      try {
        const body = await readJson(res);
        if (!body.tooBig) parsed = (body.json ?? {}) as typeof parsed;
      } catch {
        parsed = {};
      }
      if (typeof parsed.access_token !== 'string' || parsed.access_token === '') {
        const f: GbpFailure = { ok: false, permanent: false, status: res.status, code: 'BAD_RESPONSE' };
        logFailure('token', f);
        return f;
      }
      const seconds = typeof parsed.expires_in === 'number' && parsed.expires_in > 0 ? parsed.expires_in : 3600;
      cached = { token: parsed.access_token, until: now() + seconds * 1000 - MARGIN_MS };
      return { ok: true, token: cached.token };
    },
  };
}
