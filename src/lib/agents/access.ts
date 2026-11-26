// AI-29: what the signed-in person may do on the Tim AI screens, asked of hydromart-digital with
// their own token (GET /depot/api/v1/ai/team/access), one attempt, a timeout, no retry. Anything
// but a clear answer is `unavailable`, and a page then shows nothing (fail closed). Every change
// asks again: the token's role is up to 15 minutes old.
import { apiUrlFor } from '@/lib/crm/access';
import { TIMEOUT_MS } from '@/lib/read/client';

import type { TeamAccess } from './rules';

export type TeamAccessResult = ({ kind: 'ok' } & TeamAccess) | { kind: 'none' } | { kind: 'unavailable' };

const ROLE = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;

export async function teamAccess(token: string, opts: { apiUrl?: string; fetchImpl?: typeof fetch; timeoutMs?: number } = {}): Promise<TeamAccessResult> {
  const apiUrl = opts.apiUrl ?? process.env.HYDROMART_API_URL;
  if (!apiUrl) return { kind: 'unavailable' };
  try {
    const res = await (opts.fetchImpl ?? fetch)(apiUrlFor(apiUrl, '/depot/api/v1/ai/team/access'), {
      headers: { authorization: `Bearer ${token}`, accept: 'application/json' },
      cache: 'no-store',
      signal: AbortSignal.timeout(opts.timeoutMs ?? TIMEOUT_MS),
    });
    if (res.status === 403) return { kind: 'none' };
    if (!res.ok) return { kind: 'unavailable' };
    const b: unknown = await res.json().catch(() => null);
    const o = typeof b === 'object' && b !== null ? (b as Record<string, unknown>) : {};
    if (typeof o.read !== 'boolean' || typeof o.manage !== 'boolean' || typeof o.stop !== 'boolean' || typeof o.role !== 'string' || !ROLE.test(o.role)) {
      return { kind: 'unavailable' };
    }
    // Without read there is nothing to show, whatever else is claimed.
    return o.read ? { kind: 'ok', read: true, manage: o.manage, stop: o.stop, role: o.role } : { kind: 'none' };
  } catch {
    return { kind: 'unavailable' };
  }
}
