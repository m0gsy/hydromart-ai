import type { N8nConfig } from '@/lib/events/config';
import type { OrderView } from './orders';

/**
 * AI-10: menu 1. The AI web hands the SENDER'S OWN number to n8n's `hd-wa-order-status` workflow
 * (the machine call to hydromart-digital, HD-18, is n8n's: this app never holds that scope), in the
 * POST body, over the private network. The answer is read field by field, so an address or a name
 * that ever appeared in it is dropped here (orders.ts renders only these fields too).
 *
 * `error` covers every way the answer is unknown (n8n down, HD 503/429, a timeout, a shape we do
 * not know): the caller must NOT say "no orders" then.
 */
export type OrderLookup = { kind: 'ok'; orders: OrderView[] } | { kind: 'error' };

const TIMEOUT_MS = 15_000;
const MAX_ORDERS = 25;

const text = (v: unknown, max = 200): string | null => (typeof v === 'string' && v.length <= max ? v : null);

function order(raw: unknown): OrderView | null {
  const o = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : null;
  const number = text(o?.orderNumber, 60);
  const status = text(o?.status, 40);
  if (!o || !number || !status || !Array.isArray(o.items)) return null;
  const total = typeof o.total === 'number' || typeof o.total === 'string' ? o.total : null;
  if (total === null || Number.isNaN(Number(total))) return null;
  const items = o.items
    .map((i) => (typeof i === 'object' && i !== null ? { name: text((i as { name?: unknown }).name, 120), quantity: Number((i as { quantity?: unknown }).quantity) } : null))
    .filter((i): i is { name: string; quantity: number } => i !== null && i.name !== null && Number.isFinite(i.quantity));
  return { orderNumber: number, items, total, paymentStatus: text(o.paymentStatus, 40), status, depot: text(o.depot, 120), deliveryWindow: text(o.deliveryWindow, 40), scheduledFor: text(o.scheduledFor, 40) };
}

export async function lookupOrders(n8n: N8nConfig | null, msisdn: string, fetchImpl: typeof fetch = fetch): Promise<OrderLookup> {
  if (!n8n) return { kind: 'error' };
  try {
    const res = await fetchImpl(`${n8n.origin}/webhook/hd-wa-order-status`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${n8n.token}` },
      body: JSON.stringify({ msisdn }),
      redirect: 'manual',
      cache: 'no-store',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined);
      return { kind: 'error' };
    }
    const body: unknown = await res.json().catch(() => null);
    const list = typeof body === 'object' && body !== null ? (body as { orders?: unknown }).orders : null;
    if (!Array.isArray(list)) return { kind: 'error' };
    // Unreadable rows are dropped, but a list that had rows and kept none is an error, not "no orders".
    const orders = list.slice(0, MAX_ORDERS).map(order).filter((o): o is OrderView => o !== null);
    return list.length > 0 && orders.length === 0 ? { kind: 'error' } : { kind: 'ok', orders };
  } catch {
    return { kind: 'error' };
  }
}
