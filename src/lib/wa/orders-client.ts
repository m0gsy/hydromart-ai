import type { N8nConfig } from '@/lib/events/config';
import type { OrderView } from './orders';

/**
 * AI-10: menu 2 (AI-1 moved it from 1), and BATAL's lookup. The AI web hands the SENDER'S OWN number to n8n's `hd-wa-order-status` workflow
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
  const waPaymentMethod = o.waPaymentMethod === 'CASH' || o.waPaymentMethod === 'QRIS' ? o.waPaymentMethod : null;
  return { orderNumber: number, items, total, paymentStatus: text(o.paymentStatus, 40), status, depot: text(o.depot, 120), deliveryWindow: text(o.deliveryWindow, 40), scheduledFor: text(o.scheduledFor, 40), waPaymentMethod };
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

/**
 * AI-1: the four ordering calls (catalog, quote, place, cancel), each through its own n8n workflow
 * (`hd-wa-order-<name>`, which holds the machine scope `orderViaWhatsApp`; this app never does). Personal data
 * (number, name, pin, address) sits nested under `customer`, as HD's contract wants. The answer is returned raw
 * for order-wa.ts to read field by field; `null` is every way it is unknown (n8n down, HD 5xx after n8n's retry,
 * a timeout, a body that is not JSON). 60 seconds: n8n tries HD twice, 15 seconds each, 5 seconds apart.
 */
export type WaOrderCall = 'catalog' | 'quote' | 'place' | 'cancel';
const ORDER_TIMEOUT_MS = 60_000;

export async function callWaOrder(n8n: N8nConfig | null, call: WaOrderCall, body: Record<string, unknown>, fetchImpl: typeof fetch = fetch): Promise<unknown> {
  if (!n8n) return null;
  try {
    const res = await fetchImpl(`${n8n.origin}/webhook/hd-wa-order-${call}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${n8n.token}` },
      body: JSON.stringify(body),
      redirect: 'manual',
      cache: 'no-store',
      signal: AbortSignal.timeout(ORDER_TIMEOUT_MS),
    });
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined);
      return null;
    }
    return await res.json().catch(() => null);
  } catch {
    return null;
  }
}
