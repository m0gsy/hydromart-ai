// AI-7b: the server-side read client. Every call is made on the server with the person's own
// session token as Bearer (audience hydromart-ai); the token never reaches the browser, and
// this module is only imported from server components.
//
// One attempt per call, no retries: a 429 or a 5xx answered again at once is how a struggling
// API stays struggling. The answer is an outcome, never a throw, so a page decides what to say.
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

/** When the API first stopped answering, until it answers again; per server process. */
export const outage: { since: number | null; clear(): void } = {
  since: null,
  clear() {
    this.since = null;
  },
};

export const lastGood = new LastGood();

type Options = {
  apiUrl: string;
  token: string;
  /** Whose answers these are: the cache never mixes people. */
  account: string;
  fetchImpl?: typeof fetch;
  now?: () => number;
  timeoutMs?: number;
  signal?: AbortSignal;
  cache?: LastGood;
};

const STATUSES = new Set(['ok', 'belum_ada', 'ditahan']);

/** Whether a body is an answer envelope: enough to trust the fields the pages read. */
export function isAnswer(body: unknown): body is Answer {
  if (typeof body !== 'object' || body === null) return false;
  const b = body as Record<string, unknown>;
  const period = b.period as Record<string, unknown> | null;
  return (
    typeof b.metricId === 'string' &&
    typeof b.status === 'string' &&
    STATUSES.has(b.status) &&
    typeof b.asOf === 'string' &&
    !Number.isNaN(Date.parse(b.asOf)) &&
    typeof period === 'object' &&
    period !== null &&
    typeof period.from === 'string' &&
    typeof period.to === 'string'
  );
}

const troubleOf = (status: number): Trouble => (status === 429 ? 'dibatasi' : status >= 500 ? 'server' : 'jawaban');

/** A reader of the API for one person. `get` answers with an outcome and never throws. */
export function createReader(opts: Options) {
  const doFetch = opts.fetchImpl ?? fetch;
  const now = opts.now ?? Date.now;
  const cache = opts.cache ?? lastGood;
  const base = new URL(opts.apiUrl);

  async function get<T>(path: string, params: Record<string, string>, valid: (b: unknown) => b is T): Promise<Outcome<T>> {
    const url = new URL(path, base);
    for (const [k, v] of Object.entries(params).sort(([a], [b]) => a.localeCompare(b))) url.searchParams.set(k, v);
    const key = `${opts.account}|${url.pathname}?${url.searchParams}`;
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
          cache.set(key, body, now());
          outage.clear();
          return { kind: 'ok', data: body };
        }
        trouble = 'jawaban';
      } else {
        trouble = troubleOf(res.status);
      }
    } catch (error) {
      trouble = (error as Error)?.name === 'TimeoutError' || (error as Error)?.name === 'AbortError' ? 'timeout' : 'jaringan';
    }
    // The API answered wrongly or not at all (a 400 of ours counts: nothing here is trustworthy).
    outage.since ??= now();
    const kept = cache.get(key, now());
    if (kept) return { kind: 'cached', data: kept.data as T, at: kept.at, why: trouble };
    return { kind: 'trouble', why: trouble };
  }

  return {
    get,
    /** One metric answer (the envelope). */
    answer: (path: string, params: Record<string, string>) => get(path, params, isAnswer),
  };
}

export type Reader = ReturnType<typeof createReader>;
