// AI-13a: what the signed-in person may do in the calon mitra CRM, asked of hydromart-digital
// with their own token (GET /depot/api/v1/ai/crm/access), the way src/lib/read/client.ts asks
// for figures: one attempt, a timeout, no retry. Anything but a clear answer is `unavailable`,
// and a page then shows no CRM data at all (fail closed).
import { TIMEOUT_MS } from '@/lib/read/client';

export type LegalEntity = { id: string; name: string };

export type CrmAccess =
  /**
   * Nothing to show. no-capability: no prospectRead (403), "Anda belum punya akses ke CRM calon
   * mitra" with Minta akses. no-legal-entity: allowed in, but for no legal entity.
   */
  | { kind: 'none'; reason: 'no-capability' | 'no-legal-entity' }
  /** prospectCrm: names, phone numbers and every write. `settings` is prospectSettings. */
  | { kind: 'full'; settings: boolean; legalEntities: LegalEntity[] }
  /** prospectRead only: aggregates, no names, no phone numbers. */
  | { kind: 'aggregate'; legalEntities: LegalEntity[] }
  | { kind: 'unavailable' };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

function entitiesOf(v: unknown): LegalEntity[] | null {
  if (!Array.isArray(v)) return null;
  const out: LegalEntity[] = [];
  for (const e of v) {
    if (!isObject(e) || typeof e.id !== 'string' || !UUID.test(e.id) || typeof e.name !== 'string') return null;
    if (e.name.length > 120) return null; // not a name: the whole answer is not trusted
    out.push({ id: e.id.toLowerCase(), name: e.name });
  }
  return out;
}

/** A path on hydromart's API. The base's own path prefix, if any, is kept (new URL('/x', base) would drop it). */
export function apiUrlFor(apiUrl: string, path: string): URL {
  const base = new URL(apiUrl);
  return new URL(base.pathname.replace(/[/]+$/, '') + path, base);
}

type Options = { apiUrl?: string; fetchImpl?: typeof fetch; timeoutMs?: number };

export async function crmAccess(token: string, opts: Options = {}): Promise<CrmAccess> {
  const apiUrl = opts.apiUrl ?? process.env.HYDROMART_API_URL;
  if (!apiUrl) return { kind: 'unavailable' };
  try {
    const url = apiUrlFor(apiUrl, '/depot/api/v1/ai/crm/access');
    const res = await (opts.fetchImpl ?? fetch)(url, {
      headers: { authorization: `Bearer ${token}`, accept: 'application/json' },
      cache: 'no-store',
      signal: AbortSignal.timeout(opts.timeoutMs ?? TIMEOUT_MS),
    });
    if (res.status === 403) return { kind: 'none', reason: 'no-capability' };
    if (!res.ok) return { kind: 'unavailable' };
    const body: unknown = await res.json().catch(() => null);
    if (!isObject(body) || typeof body.full !== 'boolean') return { kind: 'unavailable' };
    const legalEntities = entitiesOf(body.legalEntities);
    if (!legalEntities) return { kind: 'unavailable' };
    if (legalEntities.length === 0) return { kind: 'none', reason: 'no-legal-entity' };
    if (!body.full) return { kind: 'aggregate', legalEntities };
    if (typeof body.settings !== 'boolean') return { kind: 'unavailable' };
    return { kind: 'full', settings: body.settings, legalEntities };
  } catch {
    return { kind: 'unavailable' };
  }
}
