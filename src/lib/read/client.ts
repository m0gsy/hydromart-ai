// AI-7b: the server-side read client. Every call is made on the server with the person's own
// session token as Bearer (audience hydromart-ai); the token never reaches the browser, and
// this module is only imported from server components.
//
// One attempt per call, no retries: a 429 or a 5xx answered again at once is how a struggling
// API stays struggling. The answer is an outcome, never a throw, so a page decides what to say.
import { wibDate } from './format';
import type { Answer } from './types';

export const TIMEOUT_MS = 8_000;
/** A last-good answer older than this is gone. */
export const CACHE_TTL_MS = 24 * 3_600_000;
export const CACHE_MAX = 500;

export type Trouble = 'timeout' | 'dibatasi' | 'server' | 'jaringan' | 'jawaban';

export type Outcome<T = Answer> =
  /** Read now. */
  | { kind: 'ok'; data: T }
  /** The call failed, and this is the last good answer for it (at most 24 h old), read at `at`. */
  | { kind: 'cached'; data: T; at: number; why: Trouble }
  /** 401: the token is no good here; the page sends the browser round the sign-in again. */
  | { kind: 'expired' }
  /** 403: this role may not read it. Not worth retrying. */
  | { kind: 'denied' }
  /** The API cannot be reached and there is nothing to show instead. */
  | { kind: 'trouble'; why: Trouble };

type Entry = { data: unknown; at: number };

/** In memory, per server process: it is only there to say something true during an outage. */
export class LastGood {
  private entries = new Map<string, Entry>();
  constructor(private max = CACHE_MAX, private ttl = CACHE_TTL_MS) {}

  set(key: string, data: unknown, now: number) {
    this.entries.delete(key);
    this.entries.set(key, { data, at: now });
    // Maps iterate in insertion order: the first key is the oldest write.
    while (this.entries.size > this.max) this.entries.delete(this.entries.keys().next().value as string);
  }

  get(key: string, now: number): Entry | null {
    const entry = this.entries.get(key);
    if (!entry) return null;
    if (now - entry.at > this.ttl) {
      this.entries.delete(key);
      return null;
    }
    return entry;
  }

  get size() {
    return this.entries.size;
  }
}


// A change of a person's legal-entity grant shows after at most 5 minutes (the reuse below) and
// mode gangguan may show figures read under the old grant for up to 24 h (the last-good cache):
// both are kept short of the 15-minute token only by the scope answer, and accepted.
/** What a failed call falls back to (24 h). */
export const lastGood = new LastGood();
/** Settled answers (their period ended before today in WIB) reused for a few minutes. */
export const FRESH_TTL_MS = 5 * 60_000;
export const freshAnswers = new LastGood(CACHE_MAX, FRESH_TTL_MS);
/** Identical calls in flight at once share one fetch. */
const inflight = new Map<string, Promise<Outcome<unknown>>>();

type Options = {
  apiUrl: string;
  token: string;
  /** Tells one token of an account from another (its expiry): they never share an in-flight fetch. */
  tokenId?: string | number;
  /** Whose answers these are (account, role, depot): the caches never mix people or scopes. */
  account: string;
  fetchImpl?: typeof fetch;
  now?: () => number;
  timeoutMs?: number;
  signal?: AbortSignal;
  cache?: LastGood;
  fresh?: LastGood;
};

const STATUSES = new Set(['ok', 'belum_ada', 'ditahan']);
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const nullableText = (v: unknown) => v === null || typeof v === 'string';

/** Whether a body is an answer envelope: enough to trust every field the pages read. */
export function isAnswer(body: unknown): body is Answer {
  if (!isObject(body)) return false;
  const { period, scope, depots } = body;
  return (
    typeof body.metricId === 'string' &&
    typeof body.status === 'string' &&
    STATUSES.has(body.status) &&
    typeof body.asOf === 'string' &&
    !Number.isNaN(Date.parse(body.asOf)) &&
    isObject(period) &&
    typeof period.from === 'string' &&
    typeof period.to === 'string' &&
    isObject(scope) &&
    (body.reason === undefined || typeof body.reason === 'string') &&
    (depots === undefined ||
      (Array.isArray(depots) &&
        depots.every((d) => isObject(d) && typeof d.depotId === 'string' && nullableText(d.code) && nullableText(d.label))))
  );
}

const troubleOf = (status: number): Trouble => (status === 429 ? 'dibatasi' : status >= 500 ? 'server' : 'jawaban');

/** A reader of the API for one person. `get` answers with an outcome and never throws. */
export function createReader(opts: Options) {
  const doFetch = opts.fetchImpl ?? fetch;
  const now = opts.now ?? Date.now;
  const cache = opts.cache ?? lastGood;
  const fresh = opts.fresh ?? freshAnswers;
  const base = new URL(opts.apiUrl);

  async function fetchOnce<T>(
    url: URL,
    key: string,
    valid: (b: unknown) => b is T,
  ): Promise<Outcome<T>> {
    const signal = AbortSignal.timeout(opts.timeoutMs ?? TIMEOUT_MS);
    let trouble: Trouble;
    try {
      const res = await doFetch(url, {
        headers: { authorization: `Bearer ${opts.token}`, accept: 'application/json' },
        cache: 'no-store',
        signal: opts.signal ? AbortSignal.any([signal, opts.signal]) : signal,
      });
      if (res.status === 401) return { kind: 'expired' };
      if (res.status === 403) return { kind: 'denied' };
      if (res.ok) {
        const body: unknown = await res.json().catch(() => null);
        if (valid(body)) {
          const answer = isAnswer(body) ? body : null;
          // Only a real number is worth remembering: a belum_ada must not replace the last good one.
          if (!answer || answer.status === 'ok') cache.set(key, body, now());
          // A day that has ended does not change: reuse it for a few minutes.
          if (answer?.status === 'ok' && answer.period.to < wibDate(now())) fresh.set(key, body, now());
          return { kind: 'ok', data: body };
        }
        console.warn(`read API: ${url.pathname} answered with a body this app does not understand`);
        return { kind: 'trouble', why: 'jawaban' };
      }
      trouble = troubleOf(res.status);
      if (trouble === 'jawaban') {
        // A refusal of our own request is a bug here, not an outage: say so, never show old numbers.
        console.warn(`read API: ${url.pathname} refused the request (${res.status})`);
        return { kind: 'trouble', why: 'jawaban' };
      }
    } catch (error) {
      trouble = (error as Error)?.name === 'TimeoutError' || (error as Error)?.name === 'AbortError' ? 'timeout' : 'jaringan';
    }
    const kept = cache.get(key, now());
    if (kept) return { kind: 'cached', data: kept.data as T, at: kept.at, why: trouble };
    return { kind: 'trouble', why: trouble };
  }

  function get<T>(path: string, params: Record<string, string>, valid: (b: unknown) => b is T): Promise<Outcome<T>> {
    const url = new URL(path, base);
    for (const [k, v] of Object.entries(params).sort(([a], [b]) => a.localeCompare(b))) url.searchParams.set(k, v);
    const key = `${opts.account}|${url.pathname}?${url.searchParams}`;
    const reused = fresh.get(key, now());
    if (reused) return Promise.resolve({ kind: 'ok', data: reused.data as T });
    const flight = `${key}|${opts.tokenId ?? ''}`;
    const running = inflight.get(flight);
    if (running) return running as Promise<Outcome<T>>;
    const call = fetchOnce(url, key, valid).finally(() => inflight.delete(flight));
    inflight.set(flight, call);
    return call;
  }

  return {
    get,
    /** One metric answer (the envelope). */
    answer: (path: string, params: Record<string, string>) => get(path, params, isAnswer),
  };
}

export type Reader = ReturnType<typeof createReader>;
