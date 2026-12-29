// The AI web's own read-only identity at hydromart-digital: a machine account (scope aiReadAgent),
// used by the morning scans of the agents (Keuangan; Stok Depot, Kepatuhan, SDM dan Operasional) and the WhatsApp depot list, which run with no signed-in person. HYDROMART_MACHINE_ID and
// HYDROMART_MACHINE_SECRET are set on the aiweb service alone; blank means off, and everything that
// needs it then says so instead of failing. The exchange is the one n8n's "Token akun mesin" node
// makes: POST /auth/api/v1/auth/machine/token with {accountId, secret}, answering
// {tokenType, accessToken, expiresIn}. The token is kept in memory until shortly before it ends,
// and neither it nor the secret is ever logged.
import { apiUrlFor } from '@/lib/crm/access';
import { createReader, TIMEOUT_MS, type Reader } from '@/lib/read/client';

const EARLY_MS = 60_000;
type Env = Record<string, string | undefined>;
let cached: { token: string; until: number } | null = null;

const identity = (env: Env) => {
  const id = env.HYDROMART_MACHINE_ID?.trim();
  const secret = env.HYDROMART_MACHINE_SECRET?.trim();
  return id && secret ? { id, secret } : null;
};

/** Whether the AI web has a read identity of its own (both variables set). */
export const machineConfigured = (env: Env = process.env): boolean => identity(env) !== null && Boolean(env.HYDROMART_API_URL);

/** A token for the machine account, from memory while it lasts, else a fresh one; null when off or when the exchange failed. */
export async function machineToken(env: Env = process.env, fetchImpl: typeof fetch = fetch, now: number = Date.now()): Promise<string | null> {
  const who = identity(env);
  const apiUrl = env.HYDROMART_API_URL;
  if (!who || !apiUrl) return null;
  if (cached && cached.until > now) return cached.token;
  try {
    const res = await fetchImpl(apiUrlFor(apiUrl, '/auth/api/v1/auth/machine/token'), {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ accountId: who.id, secret: who.secret }),
      redirect: 'manual',
      cache: 'no-store',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) {
      console.error(`machine account: token exchange answered HTTP ${res.status}`);
      return null;
    }
    const body: unknown = await res.json().catch(() => null);
    const o = typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {};
    if (typeof o.accessToken !== 'string' || !/^[A-Za-z0-9._~+/=-]{20,4000}$/.test(o.accessToken) || typeof o.expiresIn !== 'number' || !(o.expiresIn > 0)) {
      console.error('machine account: token exchange answered something this app does not understand');
      return null;
    }
    cached = { token: o.accessToken, until: now + Math.max(0, o.expiresIn * 1000 - EARLY_MS) };
    return o.accessToken;
  } catch (error) {
    console.error(`machine account: token exchange failed (${(error as Error).name})`);
    return null;
  }
}

/**
 * A fetch that answers a 401 by forgetting the kept token, getting a new one and asking once more: a
 * token the pipeline rotated, or one the server ended early, costs one call, not a whole scan.
 */
export function withTokenRetry(env: Env, base: typeof fetch): typeof fetch {
  return (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const res = await base(input, init);
    if (res.status !== 401) return res;
    forgetMachineToken();
    const fresh = await machineToken(env, base);
    if (!fresh) return res;
    await res.body?.cancel().catch(() => undefined);
    const headers = new Headers(init?.headers);
    headers.set('authorization', `Bearer ${fresh}`);
    return base(input, { ...init, headers });
  }) as typeof fetch;
}

/** A reader of the read API as the machine account, or null when it is off or no token could be had. */
export async function machineReader(env: Env = process.env, fetchImpl: typeof fetch = fetch): Promise<Reader | null> {
  const token = await machineToken(env, fetchImpl);
  return token && env.HYDROMART_API_URL ? createReader({ apiUrl: env.HYDROMART_API_URL, token, account: 'ai-web-machine', fetchImpl: withTokenRetry(env, fetchImpl) }) : null;
}

/** For tests: forget the kept token. */
export const forgetMachineToken = () => {
  cached = null;
};
