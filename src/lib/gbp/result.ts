/**
 * AI-20: what every Google call answers with. Never a body, header or message: a status and a short code
 * (Google's own error status string such as PERMISSION_DENIED, or NETWORK, TIMEOUT, REDIRECT, BAD_RESPONSE).
 * The job retries, not the adapter: `permanent` says whether trying again can ever help.
 */
export type GbpFailure = { ok: false; permanent: boolean; status: number; code: string; retryAfterMs?: number };
export type GbpResult<T> = { ok: true; data: T } | GbpFailure;

export const TIMEOUT_MS = 10_000;
export type FetchImpl = (url: string, init: RequestInit) => Promise<Response>;

/** A code safe to store and log: Google's UPPER_SNAKE status string, else the HTTP status. */
export const safeCode = (raw: unknown, status: number): string => (typeof raw === 'string' && /^[A-Z][A-Z_]{0,39}$/.test(raw) ? raw : `HTTP_${status}`);

/** The one log line of a failed call: fixed fields only. */
export const logFailure = (op: string, f: GbpFailure): void => console.warn(`gbp: ${op} ${f.status} ${f.code}`);

/** One request with the fixed timeout; redirects are never followed (a Location could carry the token elsewhere). */
export async function send(fetchImpl: FetchImpl, url: string, init: RequestInit): Promise<Response | GbpFailure> {
  try {
    const res = await fetchImpl(url, { ...init, redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (res.status >= 300 && res.status < 400) return { ok: false, permanent: true, status: res.status, code: 'REDIRECT' };
    return res;
  } catch (e) {
    const timeout = e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError');
    return { ok: false, permanent: false, status: 0, code: timeout ? 'TIMEOUT' : 'NETWORK' };
  }
}

/** Seconds in Retry-After, capped at one hour; dates are ignored. */
export function retryAfterMs(res: Response): number | undefined {
  const s = Number(res.headers.get('retry-after'));
  return Number.isFinite(s) && s > 0 ? Math.min(s, 3600) * 1000 : undefined;
}

export const MAX_BODY = 1_000_000;

/** The body as text capped at 1 MB, then JSON: `tooBig` for a longer one, `json: undefined` when it does not parse. */
export async function readJson(res: Response): Promise<{ tooBig: true } | { tooBig: false; json: unknown }> {
  const text = await res.text();
  if (text.length > MAX_BODY) return { tooBig: true };
  try {
    return { tooBig: false, json: JSON.parse(text) as unknown };
  } catch {
    return { tooBig: false, json: undefined };
  }
}

/** Reads Google's error status string from a failed body; the body itself is dropped at once. */
export async function failureOf(res: Response): Promise<GbpFailure> {
  let code: unknown;
  try {
    const body = await readJson(res);
    code = body.tooBig ? undefined : (body.json as { error?: { status?: unknown } } | undefined)?.error?.status;
  } catch {
    code = undefined;
  }
  const status = res.status;
  const permanent = !(status === 429 || status >= 500 || status === 408);
  const wait = retryAfterMs(res);
  return { ok: false, permanent, status, code: safeCode(code, status), ...(wait ? { retryAfterMs: wait } : {}) };
}
