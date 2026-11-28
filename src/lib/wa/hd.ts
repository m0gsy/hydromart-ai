import { apiUrlFor } from '@/lib/crm/access';
import { machineToken, withTokenRetry } from '@/lib/agents/machine';
import type { DepotView } from './depots';
import { todayHours } from './hours';
import type { PullItem } from './optouts';

/**
 * AI-10: the calls number 2 makes to hydromart-digital. The STOP list routes use the AI web's own
 * machine account (scope waOptOutSync, contracts/ai-v1/whatsapp.openapi.json); the depot list is
 * anonymous. The order lookup is not here: it goes through n8n (orders-client.ts). A call answers
 * an outcome, never a throw, and never logs a body, a number or a token.
 */
type Env = Record<string, string | undefined>;
export type HdDeps = { env?: Env; fetchImpl?: typeof fetch };
export type Fail = { ok: false; error: string };

const TIMEOUT_MS = 10_000;

async function machineCall(path: string, init: RequestInit, deps: HdDeps): Promise<Response | Fail> {
  const env = deps.env ?? process.env;
  const base = deps.fetchImpl ?? fetch;
  const apiUrl = env.HYDROMART_API_URL;
  const token = apiUrl ? await machineToken(env, base) : null;
  if (!apiUrl || !token) return { ok: false, error: 'NO_MACHINE_ACCOUNT' };
  try {
    return await withTokenRetry(env, base)(apiUrlFor(apiUrl, path), {
      ...init,
      headers: { accept: 'application/json', ...(init.body ? { 'content-type': 'application/json' } : {}), authorization: `Bearer ${token}` },
      redirect: 'manual',
      cache: 'no-store',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (error) {
    return { ok: false, error: (error as Error)?.name || 'ERROR' };
  }
}

const isFail = (r: Response | Fail): r is Fail => !(r instanceof Response);

/** One page of number 1's STOP rows after `after` (the caller backs the cursor up by the overlap). */
export async function pullOptOuts(after: number, deps: HdDeps = {}): Promise<{ ok: true; items: PullItem[]; nextAfter: number } | Fail> {
  const res = await machineCall(`/crm/api/v1/whatsapp/opt-outs?after=${Math.max(0, Math.floor(after))}&limit=500`, { method: 'GET' }, deps);
  if (isFail(res)) return res;
  if (!res.ok) {
    await res.body?.cancel().catch(() => undefined);
    return { ok: false, error: `HTTP_${res.status}` };
  }
  const body: unknown = await res.json().catch(() => null);
  const o = typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : null;
  if (!o || !Array.isArray(o.items) || typeof o.nextAfter !== 'number') return { ok: false, error: 'ANSWER' };
  const items: PullItem[] = [];
  for (const raw of o.items) {
    const i = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
    // A row we cannot read is skipped, never guessed at: the next pull shows it again if HD fixes it.
    if (typeof i.id !== 'string' || typeof i.seq !== 'number' || typeof i.phone !== 'string' || typeof i.granted !== 'boolean' || typeof i.recordedAt !== 'string') continue;
    if (i.purpose !== 'MARKETING' || Number.isNaN(Date.parse(i.recordedAt))) continue;
    items.push({ id: i.id, seq: i.seq, phone: i.phone, purpose: i.purpose, granted: i.granted, source: String(i.source ?? ''), recordedAt: i.recordedAt });
  }
  return { ok: true, items, nextAfter: o.nextAfter };
}

export type PushItem = { eventId: string; phone: string; purpose: 'MARKETING'; granted: boolean; recordedAt: string };

/** Pushes number 2's own STOP/MULAI (the contract takes at most 200, replays are no-ops). */
export async function pushOptOuts(items: readonly PushItem[], deps: HdDeps = {}): Promise<{ ok: true } | Fail> {
  const res = await machineCall('/crm/api/v1/whatsapp/opt-outs', { method: 'POST', body: JSON.stringify({ items }) }, deps);
  if (isFail(res)) return res;
  await res.body?.cancel().catch(() => undefined);
  return res.ok ? { ok: true } : { ok: false, error: `HTTP_${res.status}` };
}

const TTL_MS = 10 * 60_000;
let depotCache: { at: number; list: DepotView[] } | null = null;
/** For tests. */
export const forgetDepots = () => {
  depotCache = null;
};

/** The active depots HD's anonymous list shows, reduced to what the reply needs; kept 10 minutes in memory. null when HD cannot be read. */
export async function fetchDepots(deps: HdDeps = {}, now: Date = new Date()): Promise<DepotView[] | null> {
  if (depotCache && now.getTime() - depotCache.at < TTL_MS) return depotCache.list;
  const apiUrl = (deps.env ?? process.env).HYDROMART_API_URL;
  if (!apiUrl) return null;
  try {
    const res = await (deps.fetchImpl ?? fetch)(apiUrlFor(apiUrl, '/depot/api/v1/depots?limit=100'), {
      headers: { accept: 'application/json' },
      redirect: 'manual',
      cache: 'no-store',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined);
      return null;
    }
    const body: unknown = await res.json().catch(() => null);
    const rows = Array.isArray(body) ? body : typeof body === 'object' && body !== null && Array.isArray((body as { items?: unknown }).items) ? (body as { items: unknown[] }).items : null;
    if (!rows) return null;
    const list: DepotView[] = [];
    for (const raw of rows) {
      const d = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
      if (typeof d.name !== 'string' || typeof d.address !== 'string' || typeof d.city !== 'string') continue;
      const hold = typeof d.qualityHold === 'object' && d.qualityHold !== null ? (d.qualityHold as { active?: unknown }).active === true : false;
      list.push({ name: d.name, address: d.address, city: d.city, held: hold, ...todayHours(d.operatingHours, d.holidays, now) });
    }
    depotCache = { at: now.getTime(), list };
    return list;
  } catch {
    return null;
  }
}
