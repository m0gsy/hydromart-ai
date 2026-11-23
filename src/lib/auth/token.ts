import { createPublicKey, verify as verifySignature, type KeyObject } from 'node:crypto';

/**
 * AI-3c: the tokens hydromart-digital's auth-service signs for a person on the AI web, checked
 * the way hydromart-digital's own services check them (its packages/platform
 * src/nest/external-access.ts, which this follows line for line): ES256 under the published key
 * the token's `kid` names, issuer hydromart-auth, the one audience hydromart-ai, expiry and
 * not-before. The algorithm is pinned here and never read from the token.
 */
export const TOKEN_ISSUER = 'hydromart-auth';
export const AI_TOKEN_AUDIENCE = 'hydromart-ai';
const ALGORITHM = 'ES256';
/** Where hydromart-digital's public API publishes the keys (contracts/ai-v1/auth.openapi.json). */
export const JWKS_PATH = '/auth/api/v1/auth/jwks';

export type AiClaims = {
  /** The person's account id in hydromart-digital. */
  sub: string;
  /** Their role there, as the token was signed: a role change shows within 15 minutes. */
  role: string;
  depotId: string | null;
  /** Expiry, seconds since the epoch. */
  exp: number;
};

type Json = Record<string, unknown>;

function decodePart(part: string): Json | null {
  try {
    const value: unknown = JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : null;
  } catch {
    return null;
  }
}

/** The claims of a token this deployment can prove auth-service issued for the AI web, or null. */
export function verifyAiToken(
  token: string,
  keys: ReadonlyMap<string, KeyObject>,
  nowMs: number = Date.now(),
): AiClaims | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [head, body, sig] = parts as [string, string, string];
  const header = decodePart(head);
  const payload = decodePart(body);
  if (!header || !payload) return null;
  if (header.alg !== ALGORITHM || typeof header.kid !== 'string') return null;
  const key = keys.get(header.kid);
  if (!key) return null;

  // A JWS ES256 signature is r||s, 64 bytes, not DER; `ieee-p1363` is that layout.
  const signature = Buffer.from(sig, 'base64url');
  if (signature.length !== 64) return null;
  const signed = Buffer.from(`${head}.${body}`);
  if (!verifySignature('sha256', signed, { key, dsaEncoding: 'ieee-p1363' }, signature)) {
    return null;
  }

  const now = nowMs / 1000;
  // One audience, as a string: a token for two audiences is a token for neither, and a machine
  // account's token (audience hydromart-machine) is not a person's session.
  if (payload.iss !== TOKEN_ISSUER || payload.aud !== AI_TOKEN_AUDIENCE) return null;
  if (typeof payload.exp !== 'number' || payload.exp <= now) return null;
  if (payload.nbf !== undefined && (typeof payload.nbf !== 'number' || payload.nbf > now)) {
    return null;
  }
  if (typeof payload.sub !== 'string' || payload.sub.length === 0) return null;
  if (typeof payload.role !== 'string' || payload.role.length === 0) return null;

  return {
    sub: payload.sub,
    role: payload.role,
    depotId: typeof payload.depotId === 'string' ? payload.depotId : null,
    exp: payload.exp,
  };
}

const TTL_MS = 30_000;
const MAX_STALE_MS = 60_000;
const RETRY_MS = 5_000;
const TIMEOUT_MS = 5_000;
const NO_KEYS: ReadonlyMap<string, KeyObject> = new Map();

export type KeyStoreOptions = {
  ttlMs?: number;
  maxStaleMs?: number;
  retryMs?: number;
  fetchImpl?: typeof fetch;
  now?: () => number;
};

/**
 * The public keys auth-service publishes, re-read every 30 seconds.
 *
 * This is the kill switch: auth-service turns every AI web session off by publishing an empty
 * set, and this server drops the keys within one refresh. A set that cannot be re-read is
 * trusted for 60 seconds and then not at all, so the switch also holds when hydromart-digital
 * goes down right after it is thrown. Failing closed costs the AI web its sessions for that
 * minute; failing open would make the switch a suggestion.
 */
export class KeyStore {
  private keys: ReadonlyMap<string, KeyObject> = NO_KEYS;
  private loadedAt = Number.NEGATIVE_INFINITY;
  private triedAt = Number.NEGATIVE_INFINITY;
  private inflight: Promise<void> | null = null;
  private readonly ttlMs: number;
  private readonly maxStaleMs: number;
  private readonly retryMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;

  constructor(
    readonly url: string,
    options: KeyStoreOptions = {},
  ) {
    this.ttlMs = options.ttlMs ?? TTL_MS;
    this.maxStaleMs = options.maxStaleMs ?? MAX_STALE_MS;
    this.retryMs = options.retryMs ?? RETRY_MS;
    this.fetchImpl = options.fetchImpl ?? ((input, init) => fetch(input, init));
    this.now = options.now ?? Date.now;
  }

  /** The keys to verify with right now: none once the last good read is too old. */
  current(): ReadonlyMap<string, KeyObject> {
    return this.now() - this.loadedAt <= this.maxStaleMs ? this.keys : NO_KEYS;
  }

  /**
   * Re-reads the set when it is older than the refresh interval. Never throws. Concurrent
   * callers share one request, and a failed read is not retried for 5 seconds, so an
   * unreachable hydromart-digital is not also flooded by every page view.
   */
  refresh(): Promise<void> {
    const now = this.now();
    if (now - this.loadedAt < this.ttlMs || now - this.triedAt < this.retryMs) {
      return this.inflight ?? Promise.resolve();
    }
    this.inflight ??= this.load().finally(() => {
      this.inflight = null;
    });
    return this.inflight;
  }

  private async load(): Promise<void> {
    this.triedAt = this.now();
    try {
      const res = await this.fetchImpl(this.url, {
        cache: 'no-store',
        redirect: 'error',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!res.ok) return;
      const body = (await res.json()) as { keys?: unknown } | null;
      const next = new Map<string, KeyObject>();
      for (const jwk of Array.isArray(body?.keys) ? body.keys : []) {
        const key = KeyStore.signingKey(jwk);
        if (key) next.set(key.kid, key.key);
      }
      this.keys = next;
      this.loadedAt = this.now();
    } catch {
      // Unreachable or unreadable: the previous set keeps serving until it is too old.
    }
  }

  /** A P-256 signing key with a `kid`, or null. A malformed entry costs only itself. */
  private static signingKey(jwk: unknown): { kid: string; key: KeyObject } | null {
    const k = (jwk ?? {}) as Json;
    if (k.kty !== 'EC' || k.crv !== 'P-256' || typeof k.kid !== 'string') return null;
    if (k.use !== undefined && k.use !== 'sig') return null;
    if (k.alg !== undefined && k.alg !== ALGORITHM) return null;
    try {
      const key = createPublicKey({
        key: { kty: 'EC', crv: 'P-256', x: k.x as string, y: k.y as string },
        format: 'jwk',
      });
      return { kid: k.kid, key };
    } catch {
      return null;
    }
  }
}

const stores = new Map<string, KeyStore>();

/** One key store per process for an API address. */
export function keyStore(apiUrl: string): KeyStore {
  const url = `${apiUrl}${JWKS_PATH}`;
  let store = stores.get(url);
  if (!store) {
    store = new KeyStore(url);
    stores.set(url, store);
  }
  return store;
}

/**
 * The keys to verify with now, re-read first when due. Empty means the AI web is switched off,
 * or hydromart-digital has not answered for a minute: either way no session holds.
 */
export async function currentKeys(apiUrl: string): Promise<ReadonlyMap<string, KeyObject>> {
  const store = keyStore(apiUrl);
  await store.refresh();
  return store.current();
}

/** Whether this browser's session cookie holds a token that verifies right now. */
export async function isLiveSession(apiUrl: string, token: string | undefined): Promise<boolean> {
  return token !== undefined && verifyAiToken(token, await currentKeys(apiUrl)) !== null;
}
