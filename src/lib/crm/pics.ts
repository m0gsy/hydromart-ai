// AI-13b: who can be a PIC, and what to call a PIC. hydromart lists the staff whose role holds
// prospectCrm (GET /auth/api/v1/ai/crm/pic-candidates: names only). This is for convenience and
// never an access decision, so it fails soft: no list means short ids and an empty picker.
import { TIMEOUT_MS } from '@/lib/read/client';

import { isQueue, QUEUE_NAME } from '@/lib/leads/queue';

import { apiUrlFor } from './access';

export type PicPerson = { id: string; fullName: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_PEOPLE = 500;

export const shortId = (id: string) => id.slice(0, 8);

export async function picCandidates(
  token: string,
  opts: { apiUrl?: string; fetchImpl?: typeof fetch; timeoutMs?: number } = {},
): Promise<PicPerson[]> {
  const apiUrl = opts.apiUrl ?? process.env.HYDROMART_API_URL;
  if (!apiUrl) return [];
  try {
    const res = await (opts.fetchImpl ?? fetch)(apiUrlFor(apiUrl, '/auth/api/v1/ai/crm/pic-candidates'), {
      headers: { authorization: `Bearer ${token}`, accept: 'application/json' },
      cache: 'no-store',
      signal: AbortSignal.timeout(opts.timeoutMs ?? TIMEOUT_MS),
    });
    if (!res.ok) return [];
    const body: unknown = await res.json().catch(() => null);
    const people = typeof body === 'object' && body !== null ? (body as { people?: unknown }).people : null;
    if (!Array.isArray(people)) return [];
    const out: PicPerson[] = [];
    for (const p of people.slice(0, MAX_PEOPLE)) {
      const id = (p as { id?: unknown } | null)?.id;
      const name = (p as { fullName?: unknown } | null)?.fullName;
      // A malformed entry is dropped alone: the rest of the list is still good.
      if (typeof id !== 'string' || !UUID.test(id) || typeof name !== 'string') continue;
      const fullName = name.trim();
      if (fullName.length < 1 || fullName.length > 120) continue;
      out.push({ id: id.toLowerCase(), fullName });
    }
    return out;
  } catch {
    return [];
  }
}

/** The name a PIC is shown by: Anda for the caller, the name hydromart gave, else a short id. */
export function picName(people: readonly PicPerson[], id: string, me?: string): string {
  if (isQueue(id)) return QUEUE_NAME;
  if (id === me) return 'Anda';
  return people.find((p) => p.id === id.toLowerCase())?.fullName ?? shortId(id);
}
