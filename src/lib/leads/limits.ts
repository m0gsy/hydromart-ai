/**
 * AI-14: per-IP counters of the public route. In memory, one process.
 * ponytail: counters reset on restart and are not shared; one aiweb container today. Move to a
 * database table if aiweb ever runs two replicas.
 */
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const MAX_KEYS = 50_000;

/**
 * The client address Caddy saw: the last hop of X-Forwarded-For (Caddy replaces a spoofed one).
 * ponytail: correct only while Caddy is the ONE proxy in front of aiweb (DNS-only record, no
 * `trusted_proxies`). Behind a CDN every client would share the CDN's address (one bucket, the form
 * nearly closed); then read the CDN's client header instead. A missing header is one 'unknown' bucket.
 */
export function clientIp(headers: Headers): string {
  const last = (headers.get('x-forwarded-for') ?? '').split(',').pop()?.trim();
  return last && last.length <= 64 ? last : 'unknown';
}

export class Limits {
  private hits = new Map<string, number[]>();
  private prunedAt = 0;

  constructor(private readonly now: () => number = Date.now) {}

  add(key: string): void {
    this.prune();
    const list = this.hits.get(key);
    if (list) list.push(this.now());
    else this.hits.set(key, [this.now()]);
  }

  /** Milliseconds until `key` has room again for `limit` hits in `windowMs`; 0 when it has room now. */
  wait(key: string, limit: number, windowMs: number): number {
    const t = this.now();
    const inside = (this.hits.get(key) ?? []).filter((at) => t - at < windowMs);
    return inside.length < limit ? 0 : inside[inside.length - limit]! + windowMs - t;
  }

  private prune(): void {
    const t = this.now();
    if (t - this.prunedAt < 60_000 && this.hits.size < MAX_KEYS) return;
    this.prunedAt = t;
    for (const [key, list] of this.hits) {
      const live = list.filter((at) => t - at < DAY);
      if (live.length === 0) this.hits.delete(key);
      else this.hits.set(key, live);
    }
    if (this.hits.size >= MAX_KEYS) this.hits.clear();
  }
}

/**
 * Waits until `floorMs` have passed since `started`. Every 200 of the public route waits for it, so
 * a new lead (several inserts) and a repeat of a known phone (one lookup) answer in the same time:
 * the latency must not tell who is already a calon mitra.
 * ponytail: a fixed floor; a write slower than the floor still shows. Raise the floor if the p99 of
 * a new lead ever comes near it.
 */
export async function holdUntil(started: number, floorMs: number, now: () => number = Date.now, sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))): Promise<void> {
  const left = started + floorMs - now();
  if (left > 0) await sleep(left);
}

/** Seconds the caller must wait for this address, 0 when it may go on: any POST 30/h, valid ones 5/h and 12/day. */
export function ipWait(limits: Limits, ip: string): number {
  const ms = Math.max(
    limits.wait(`any:${ip}`, 30, HOUR),
    limits.wait(`valid:${ip}`, 5, HOUR),
    limits.wait(`valid:${ip}`, 12, DAY),
  );
  return Math.ceil(ms / 1000);
}
