// AI-11: what the signed-in person may do in the CS inbox, asked of hydromart-digital with their own token
// (GET /depot/api/v1/ai/cs/access, HD PR-D: {read, reply, manage, accountId, role}), one attempt, a timeout, no
// retry. Anything but a clear answer is `unavailable` and a page then shows nothing (fail closed). Every write
// asks again: the token's role is up to 15 minutes old. The staging mock must answer this path.
import { apiUrlFor } from '@/lib/crm/access';
import { TIMEOUT_MS } from '@/lib/read/client';

import { waConfig, type WaLine } from './config';

export type CsAccess = { read: true; reply: boolean; manage: boolean; accountId: string; role: string; name: string };
export type CsAccessResult = ({ kind: 'ok' } & CsAccess) | { kind: 'none' } | { kind: 'unavailable' };

const ROLE = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Number 2 is on when WA2_ENABLED says so, whether or not the key set is complete. Everything of AI-11 is a 404 otherwise. */
export function waOn(env: Record<string, string | undefined> = process.env, line: WaLine = 'CS'): boolean {
  const c = waConfig(env, line);
  return c.ready || c.enabled;
}

/**
 * The name written on a chat the person claims. hydromart-digital sends none today, so it is the role and
 * the short account id (an optional `name` from HD is used, trimmed, without control characters, at most 80).
 */
export function displayName(role: string, accountId: string, name?: unknown): string {
  const given = typeof name === 'string' ? name.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) : '';
  return given || `${role.replace(/_/g, ' ')} ${accountId.slice(0, 8)}`;
}

export async function csAccess(token: string, opts: { apiUrl?: string; fetchImpl?: typeof fetch; timeoutMs?: number } = {}): Promise<CsAccessResult> {
  const apiUrl = opts.apiUrl ?? process.env.HYDROMART_API_URL;
  if (!apiUrl) return { kind: 'unavailable' };
  try {
    const res = await (opts.fetchImpl ?? fetch)(apiUrlFor(apiUrl, '/depot/api/v1/ai/cs/access'), {
      headers: { authorization: `Bearer ${token}`, accept: 'application/json' },
      cache: 'no-store',
      signal: AbortSignal.timeout(opts.timeoutMs ?? TIMEOUT_MS),
    });
    if (res.status === 403) return { kind: 'none' };
    if (!res.ok) return { kind: 'unavailable' };
    const b: unknown = await res.json().catch(() => null);
    const o = typeof b === 'object' && b !== null ? (b as Record<string, unknown>) : {};
    if (typeof o.read !== 'boolean' || typeof o.reply !== 'boolean' || typeof o.manage !== 'boolean') return { kind: 'unavailable' };
    if (typeof o.accountId !== 'string' || !UUID.test(o.accountId) || typeof o.role !== 'string' || !ROLE.test(o.role)) return { kind: 'unavailable' };
    // Without read there is nothing to show, whatever else is claimed.
    if (!o.read) return { kind: 'none' };
    const accountId = o.accountId.toLowerCase();
    return { kind: 'ok', read: true, reply: o.reply, manage: o.manage, accountId, role: o.role, name: displayName(o.role, accountId, o.name) };
  } catch {
    return { kind: 'unavailable' };
  }
}
