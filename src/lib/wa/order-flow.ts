import { randomUUID } from 'node:crypto';
import { Prisma, type PrismaClient } from '@/generated/prisma/client';
import { sendAlarm } from '@/lib/alarm';
import { withLegalEntities } from '@/lib/legal-entity-scope';
import { AlarmThrottle } from '@/lib/n8n-failure';
import { monthKey } from './cap';
import { lineOf, type WaConfigResult } from './config';
import type { N8nConfig } from '@/lib/events/config';
import {
  belowMinimum,
  cancelConfirm,
  cancelOffer,
  cancelText,
  DRAFT_MS,
  locationRequest,
  ORDER_COPY,
  placedText,
  productList,
  qtyButtons,
  readCancel,
  readLocation,
  readResult,
  readTap,
  refusalText,
  summaryOut,
  typedAddress,
  typedQty,
  type Method,
  type Out,
  type Product,
  type WaResult,
} from './order-wa';
import { callWaOrder, lookupOrders } from './orders-client';

/**
 * AI-1 (WA ordering, plan v3): the stateful half of ordering over number 2. One draft per conversation,
 * on its menu session row (wa_menu_sessions.order_*): Pesan lagi (the last order again, one summary) or
 * Pesan baru (location, product, quantity, address, summary). A pay tap claims the draft with one
 * conditional UPDATE before HD is asked to place it, so two taps place at most one order (HD's own
 * idempotency key, wa:<quoteId>, is the second lock). BATAL cancels an open draft, or an unpaid
 * WhatsApp order before a courier through HD.
 *
 * Personal data (the pin, the address, the summary that repeats it) is kept only while a draft lives:
 * the ids of the messages carrying it ride in the draft and their bodies are emptied when the draft
 * ends (placed, cancelled, expired, or a CS person takes the chat).
 */
type Tx = Prisma.TransactionClient;
type Scope = <T>(work: (tx: Tx) => Promise<T>) => Promise<T>;
export type OrderDeps = { db: PrismaClient; cfg: WaConfigResult; n8n: N8nConfig | null; fetchImpl?: typeof fetch; alarm?: (text: string) => Promise<unknown> };
export type OrderCtx = {
  deps: OrderDeps;
  scope: Scope;
  conversationId: string;
  legalEntityId: string;
  contactId: string;
  phone: string;
  name: string | null;
  /** The inbound message being answered (its id joins the draft when it carries the pin or the address). */
  messageId: string;
  now: Date;
  hourAgo: Date;
  web: string;
};
/** What the bot says; `keep` marks lines that repeat the draft's personal data (their ids join the draft, to be emptied with it). */
export type Said = { out: Out[]; keep?: boolean };
type Reply = Said | string | null;

type Step = 'LOCATION' | 'PRODUCT' | 'QTY' | 'ADDRESS' | 'SUMMARY';
type Draft = {
  mode: 'REPEAT' | 'NEW';
  step: Step;
  msgIds: string[];
  location?: { lat: number; lng: number };
  products?: Product[];
  productId?: string;
  productName?: string;
  quantity?: number;
  address?: string;
  total?: number;
  expectedDelivery?: string;
  methods?: Method[];
  /** The summary's revision under the same quote id: a changed price re-sends it with rev + 1 (pay ids carry it). */
  rev?: number;
};
type State = 'OPEN' | 'PLACING' | 'PLACED' | 'CANCELLED' | 'UNKNOWN';
type Session = { draft: Draft | null; placed: { orderNumber: string } | null; state: State | null; quoteId: string | null; expiresAt: Date | null; claimedAt: Date | null };

/** A PLACING claim older than this may be taken again; HD writes nothing after claim + PLACE_BY_MS, so the old call is over. */
export const RECLAIM_MS = 180_000;
export const PLACE_BY_MS = 120_000;
const CANCEL_LOOKUPS_PER_HOUR = 3;
const SELECT = { orderDraft: true, orderDraftState: true, orderQuoteId: true, orderDraftExpiresAt: true, orderDraftClaimedAt: true } as const;
const CLEARED = { orderDraft: Prisma.DbNull, orderDraftState: null, orderQuoteId: null, orderDraftExpiresAt: null, orderDraftClaimedAt: null };
const expiredAlarms = new AlarmThrottle(60 * 60_000);

const idsOf = (raw: unknown): string[] => {
  const ids = (raw as { msgIds?: unknown } | null)?.msgIds;
  // ponytail: no cap; growth is bounded by the hourly reply limit and the 15-minute idle expiry.
  return Array.isArray(ids) ? ids.filter((i): i is string => typeof i === 'string') : [];
};

/** Empties the bodies of the draft's messages, in this conversation only. */
async function scrub(tx: Tx, conversationId: string, ids: readonly string[]): Promise<void> {
  if (ids.length > 0) await tx.waMessage.updateMany({ where: { id: { in: [...ids] }, conversationId }, data: { body: null } });
}

/** CS takes the chat (or the bot hands it over): the draft ends and its messages are emptied. A place in flight still answers. */
export async function dropDraft(tx: Tx, conversationId: string): Promise<void> {
  const row = await tx.waMenuSession.findUnique({ where: { conversationId }, select: { orderDraft: true, orderDraftState: true } });
  if (!row?.orderDraftState) return;
  await scrub(tx, conversationId, idsOf(row.orderDraft));
  await tx.waMenuSession.update({ where: { conversationId }, data: CLEARED });
}

/** A pin no draft took (CS holds the chat, past the reply limit, ordering off): emptied at once. */
export async function scrubStrayPin(tx: Tx, conversationId: string, messageId: string): Promise<void> {
  const row = await tx.waMenuSession.findUnique({ where: { conversationId }, select: { orderDraft: true } });
  if (!idsOf(row?.orderDraft).includes(messageId)) await scrub(tx, conversationId, [messageId]);
}

/** The 6-hourly sweep: drafts past their time are emptied (a PLACING claim younger than RECLAIM_MS is left to finish). */
export async function purgeDrafts(d: { db: PrismaClient; cfg: WaConfigResult; now?: () => Date }): Promise<number> {
  const { cfg } = d;
  if (!cfg.ready || lineOf(cfg) !== 'CS') return 0;
  const now = d.now?.() ?? new Date();
  return withLegalEntities(d.db, [cfg.legalEntityId], async (tx) => {
    const rows = await tx.waMenuSession.findMany({
      where: { orderDraftExpiresAt: { lt: now }, OR: [{ orderDraftState: { not: 'PLACING' } }, { orderDraftClaimedAt: { lt: new Date(now.getTime() - RECLAIM_MS) } }] },
      select: { conversationId: true, orderDraft: true },
      take: 500,
    });
    for (const r of rows) {
      await scrub(tx, r.conversationId, idsOf(r.orderDraft));
      await tx.waMenuSession.updateMany({ where: { conversationId: r.conversationId, orderDraftExpiresAt: { lt: now } }, data: CLEARED });
    }
    return rows.length;
  });
}

async function read(c: OrderCtx): Promise<Session | null> {
  const row = await c.scope((tx) => tx.waMenuSession.findUnique({ where: { conversationId: c.conversationId }, select: SELECT }));
  if (!row || row.orderDraftState === null) return null;
  const state = row.orderDraftState as State;
  const raw = row.orderDraft as Record<string, unknown> | null;
  return {
    draft: state === 'PLACED' || !raw || typeof raw.step !== 'string' ? null : (raw as unknown as Draft),
    placed: state === 'PLACED' && typeof raw?.orderNumber === 'string' ? { orderNumber: raw.orderNumber } : null,
    state,
    quoteId: row.orderQuoteId,
    expiresAt: row.orderDraftExpiresAt,
    claimedAt: row.orderDraftClaimedAt,
  };
}

const live = (s: Session | null, now: Date): s is Session => s !== null && s.expiresAt !== null && s.expiresAt.getTime() > now.getTime();

/** Writes the whole draft (creates the session row when the menu never made one). */
async function write(c: OrderCtx, quoteId: string, draft: Draft): Promise<void> {
  const data = { orderDraft: draft as unknown as Prisma.InputJsonValue, orderDraftState: 'OPEN', orderQuoteId: quoteId, orderDraftExpiresAt: new Date(c.now.getTime() + DRAFT_MS), orderDraftClaimedAt: null };
  await c.scope((tx) =>
    tx.waMenuSession.upsert({
      where: { conversationId: c.conversationId },
      create: { conversationId: c.conversationId, legalEntityId: c.legalEntityId, node: 'ROOT', strikes: 0, updatedAt: c.now, ...data },
      update: data,
    }),
  );
}

/**
 * Ends a draft: its messages are emptied and only what a later tap on an old button needs stays (PLACED: the order number, for 15 minutes).
 * CANCELLED applies only if the draft is still as the caller read it (state and claim): false = it moved on (a pay tap claimed it).
 */
async function end(c: OrderCtx, s: Session | null, state: 'CANCELLED' | 'PLACED', extraIds: readonly string[] = [], placed?: { quoteId: string; orderNumber: string; method: Method }): Promise<boolean> {
  return c.scope(async (tx) => {
    await scrub(tx, c.conversationId, [...idsOf(s?.draft), ...extraIds]);
    if (placed) {
      // Only the draft this place call claimed: a draft CS dropped meanwhile stays dropped.
      await tx.waMenuSession.updateMany({
        where: { conversationId: c.conversationId, orderQuoteId: placed.quoteId },
        data: { orderDraft: { orderNumber: placed.orderNumber, method: placed.method }, orderDraftState: 'PLACED', orderDraftExpiresAt: new Date(c.now.getTime() + DRAFT_MS) },
      });
      return true;
    }
    if (!s?.quoteId) return true;
    const { count } = await tx.waMenuSession.updateMany({
      where: { conversationId: c.conversationId, orderQuoteId: s.quoteId, orderDraftState: s.state, orderDraftClaimedAt: s.claimedAt },
      data: { ...CLEARED, orderDraftState: state, orderQuoteId: s.quoteId, orderDraftExpiresAt: new Date(c.now.getTime() + DRAFT_MS) },
    });
    return count > 0;
  });
}

/** Room for one more service reply this month (cap row there, not paused, count and cost under the cap): place and cancel are never called without it. */
async function capRoom(c: OrderCtx): Promise<boolean> {
  const cfg = c.deps.cfg;
  const line = cfg.ready ? lineOf(cfg) : 'CS';
  return c.scope(async (tx) => {
    const cap = await tx.waCap.findUnique({ where: { line_category: { line, category: 'SERVICE' } } });
    if (!cap || cap.paused || cap.monthlyMessages < 1) return false;
    const used = await tx.waCostCounter.findUnique({ where: { line_monthKey_category: { line, monthKey: monthKey(c.now), category: 'SERVICE' } } });
    if ((used?.messages ?? 0) + 1 > cap.monthlyMessages) return false;
    if (cap.rateIdr === null || cap.monthlyCostIdr === null) return true;
    return Number(used?.costIdr ?? 0) + Number(cap.rateIdr) <= Number(cap.monthlyCostIdr);
  });
}

const customer = (c: OrderCtx, d?: Draft): Record<string, unknown> => ({
  msisdn: c.phone,
  ...(c.name ? { name: c.name.slice(0, 100) } : {}),
  ...(d?.mode === 'NEW' && d.location ? { location: d.location } : {}),
  ...(d?.mode === 'NEW' && d.address ? { address: d.address } : {}),
});
const ask = async (c: OrderCtx, call: 'catalog' | 'quote' | 'place', body: Record<string, unknown>): Promise<WaResult> => readResult(await callWaOrder(c.deps.n8n, call, body, c.deps.fetchImpl));

/** The answer to a tap on a summary that is not the open one (or not open any more). */
function staleText(s: Session | null, quoteId: string, now: Date): string {
  if (!s || s.quoteId !== quoteId) return ORDER_COPY.stale;
  if (s.state === 'PLACED' && s.placed) return `Pesanan ${s.placed.orderNumber} sudah tercatat. Ketik 2 untuk cek status.`;
  if (s.state === 'CANCELLED') return ORDER_COPY.draftCancelledTap;
  if (!live(s, now)) return ORDER_COPY.expired;
  if (s.state === 'PLACING') return ORDER_COPY.claimed;
  return ORDER_COPY.stale;
}

/** A draft that turned out unusable: says why, and either asks for a location (Pesan baru) or ends it. */
async function refused(c: OrderCtx, s: Session | null, quoteId: string, r: WaResult, extraIds: readonly string[] = []): Promise<Reply> {
  switch (r.kind) {
    case 'NO_PREVIOUS_ORDER':
    case 'NEED_LOCATION':
      await write(c, quoteId, { mode: 'NEW', step: 'LOCATION', msgIds: [...idsOf(s?.draft), ...extraIds] });
      return { out: [locationRequest()] };
    case 'BELOW_MINIMUM':
      await end(c, s, 'CANCELLED', extraIds);
      return belowMinimum(r.minimum);
    case 'ACCOUNT_BLOCKED':
    case 'OUT_OF_AREA':
    case 'DEPOT_NOT_ENABLED':
    case 'DEPOT_ON_HOLD':
    case 'DEPOT_CLOSED':
    case 'PRODUCT_UNAVAILABLE':
    case 'REPEAT_TOO_LARGE':
    case 'PAYMENT_UNAVAILABLE':
    case 'ALREADY_CANCELLED':
      await end(c, s, 'CANCELLED', extraIds);
      return refusalText(r.kind);
    default:
      return ORDER_COPY.busy;
  }
}

/** HD asks for what this draft already gave (a location, a last order): it cannot go on; start again. */
async function restart(c: OrderCtx, s: Session | null): Promise<string> {
  await end(c, s, 'CANCELLED');
  return ORDER_COPY.restart;
}

/** A typed line the draft cannot use is still emptied with it (it may be the address, typed a step early). */
async function hint(c: OrderCtx, s: Session, d: Draft, text: string): Promise<string> {
  await c.scope(async (tx) => {
    const { count } = await tx.waMenuSession.updateMany({
      // The expiry moves with every step (write()), so a step taken meanwhile is not written back over.
      where: { conversationId: c.conversationId, orderQuoteId: s.quoteId, orderDraftState: 'OPEN', orderDraftExpiresAt: s.expiresAt },
      data: { orderDraft: { ...d, msgIds: [...d.msgIds, c.messageId] } as unknown as Prisma.InputJsonValue },
    });
    if (count === 0) await scrub(tx, c.conversationId, [c.messageId]);
  });
  return text;
}

/** A quote that came back: the summary, and the draft at its last step. */
async function summarize(c: OrderCtx, quoteId: string, draft: Draft, r: Extract<WaResult, { kind: 'QUOTE' | 'QUOTE_CHANGED' }>, changed = false): Promise<Said> {
  await write(c, quoteId, { ...draft, step: 'SUMMARY', total: r.quote.total, expectedDelivery: r.quote.expectedDelivery, methods: r.quote.methods });
  return { out: summaryOut(r.quote, quoteId, draft.rev ?? 0, c.web, c.now, changed), keep: true };
}

/** Menu 1 or PESAN: the last order again (Pesan lagi); a number with no usable last order goes to Pesan baru. */
export async function startOrder(c: OrderCtx): Promise<Reply> {
  const s = await read(c);
  if (s && (s.state === 'PLACING' || s.state === 'UNKNOWN') && s.claimedAt && c.now.getTime() - s.claimedAt.getTime() < RECLAIM_MS) return ORDER_COPY.claimed;
  if (s && s.state !== 'PLACED' && !(await end(c, s, 'CANCELLED'))) return ORDER_COPY.claimed;
  const quoteId = randomUUID();
  const r = await ask(c, 'quote', { customer: customer(c), mode: 'REPEAT' });
  if (r.kind === 'QUOTE' || r.kind === 'QUOTE_CHANGED') return summarize(c, quoteId, { mode: 'REPEAT', step: 'SUMMARY', msgIds: [] }, r);
  // The last order cannot be repeated as it was: say why, then offer a new one from the location.
  if (r.kind === 'BELOW_MINIMUM' || r.kind === 'PRODUCT_UNAVAILABLE' || r.kind === 'REPEAT_TOO_LARGE') {
    await write(c, quoteId, { mode: 'NEW', step: 'LOCATION', msgIds: [] });
    const why = r.kind === 'BELOW_MINIMUM' ? 'di bawah minimum depot' : r.kind === 'PRODUCT_UNAVAILABLE' ? 'produknya sedang tidak tersedia' : 'lebih dari 20 per produk';
    return { out: [`Pesanan terakhirmu tidak bisa diulang (${why}). Pesan baru lewat lokasi, atau ketik 4 untuk CS.`, locationRequest()] };
  }
  return refused(c, null, quoteId, r);
}

/** A tapped `ord:` id or a shared location (`loc:`). */
export async function orderTap(c: OrderCtx, body: string): Promise<Reply> {
  const pin = readLocation(body);
  if (pin) return located(c, pin);
  const tap = readTap(body);
  if (!tap) return ORDER_COPY.stale;
  const minute = Math.floor(c.now.getTime() / 60_000);
  switch (tap.kind) {
    case 'CANCEL_NO':
      return ORDER_COPY.cancelKept;
    case 'CANCEL_PICK':
    case 'CANCEL_YES': {
      if (minute - tap.minute > DRAFT_MS / 60_000 || tap.minute > minute + 1) return ORDER_COPY.cancelExpired;
      if (tap.kind === 'CANCEL_PICK') return { out: [cancelConfirm(tap.orderNumber, minute)] };
      if (!(await capRoom(c))) return null;
      const raw = await callWaOrder(c.deps.n8n, 'cancel', { orderNumber: tap.orderNumber, customer: { msisdn: c.phone } }, c.deps.fetchImpl);
      return cancelText(readCancel(raw));
    }
  }
  const s = await read(c);
  const d = s?.draft;
  const open = live(s, c.now) && s.state === 'OPEN' && s.quoteId === tap.quoteId && d;
  switch (tap.kind) {
    case 'PRODUCT': {
      const product = open && (d.step === 'PRODUCT' || d.step === 'QTY') ? d.products?.[tap.index] : undefined;
      if (!product) return staleText(s, tap.quoteId, c.now);
      await write(c, tap.quoteId, { ...d!, step: 'QTY', productId: product.productId, productName: product.name });
      return { out: [qtyButtons(tap.quoteId, product.name)] };
    }
    case 'QTY':
      if (!open || (d.step !== 'QTY' && d.step !== 'ADDRESS') || !d.productId) return staleText(s, tap.quoteId, c.now);
      await write(c, tap.quoteId, { ...d, step: 'ADDRESS', quantity: tap.quantity });
      return ORDER_COPY.askAddress;
    case 'EDIT':
      if (!open || d.step !== 'SUMMARY') return staleText(s, tap.quoteId, c.now);
      // A new summary id: the old summary's buttons stop working.
      await write(c, randomUUID(), { mode: 'NEW', step: 'LOCATION', msgIds: d.msgIds });
      return { out: [locationRequest()] };
    case 'PAY':
      return pay(c, s, tap.quoteId, tap.method, tap.rev);
  }
}

/** The pin arrived: the nearest depot's products (Pesan baru). A pin with no draft waiting for it is emptied at once. */
async function located(c: OrderCtx, pin: { lat: number; lng: number }): Promise<Reply> {
  const s = await read(c);
  const d = s?.draft;
  if (!live(s, c.now) || s.state !== 'OPEN' || !d || d.step !== 'LOCATION' || !s.quoteId) {
    await c.scope((tx) => scrub(tx, c.conversationId, [c.messageId]));
    return ORDER_COPY.strayLocation;
  }
  const draft: Draft = { ...d, location: pin, msgIds: [...d.msgIds, c.messageId] };
  const r = await ask(c, 'catalog', { customer: customer(c, draft) });
  if (r.kind === 'CATALOG') {
    await write(c, s.quoteId, { ...draft, step: 'PRODUCT', products: r.products });
    return { out: [productList(s.quoteId, r.depot, r.products)] };
  }
  if (r.kind === 'ERROR') {
    await write(c, s.quoteId, { ...d, msgIds: draft.msgIds });
    return ORDER_COPY.busy;
  }
  if (r.kind === 'NEED_LOCATION' || r.kind === 'NO_PREVIOUS_ORDER') return restart(c, { ...s, draft });
  return refused(c, { ...s, draft }, s.quoteId, r);
}

/** Text while a draft waits for something typed: a quantity, the address; at the other steps, a hint. Null = not the draft's (the menu answers). */
export async function orderText(c: OrderCtx, text: string): Promise<Reply | undefined> {
  const s = await read(c);
  const d = s?.draft;
  if (!live(s, c.now) || s.state !== 'OPEN' || !d || !s.quoteId || d.step === 'SUMMARY') return undefined;
  if (d.step === 'LOCATION') return hint(c, s, d, ORDER_COPY.locationHint);
  if (d.step === 'PRODUCT') return hint(c, s, d, ORDER_COPY.pickHint);
  if (d.step === 'QTY') {
    const n = typedQty(text);
    if (n === null) return hint(c, s, d, ORDER_COPY.qtyHint);
    await write(c, s.quoteId, { ...d, step: 'ADDRESS', quantity: n });
    return ORDER_COPY.askAddress;
  }
  const address = typedAddress(text);
  if (!address) return hint(c, s, d, ORDER_COPY.addressHint);
  const draft: Draft = { ...d, address, msgIds: [...d.msgIds, c.messageId] };
  const r = await ask(c, 'quote', { customer: customer(c, draft), mode: 'NEW', productId: d.productId, quantity: d.quantity });
  if (r.kind === 'QUOTE' || r.kind === 'QUOTE_CHANGED') return summarize(c, s.quoteId, draft, r);
  if (r.kind === 'ERROR') {
    await write(c, s.quoteId, { ...d, msgIds: draft.msgIds });
    return ORDER_COPY.busy;
  }
  if (r.kind === 'NEED_LOCATION' || r.kind === 'NO_PREVIOUS_ORDER') return restart(c, { ...s, draft });
  return refused(c, { ...s, draft }, s.quoteId, r);
}

/** A pay button: claim the draft, then ask HD to place it (placeBy = claim + 120 s). */
async function pay(c: OrderCtx, s: Session | null, quoteId: string, method: Method, rev: number): Promise<Reply> {
  const d = s?.draft;
  const usable = live(s, c.now) && s.quoteId === quoteId && (s.state === 'OPEN' || s.state === 'UNKNOWN' || s.state === 'PLACING') && d?.step === 'SUMMARY';
  if (!usable || !d || d.total === undefined || !d.expectedDelivery) return staleText(s, quoteId, c.now);
  // A button from the summary before a price change: the customer has not seen the figures this would place at.
  if (rev !== (d.rev ?? 0)) return ORDER_COPY.newerSummary;
  if (!d.methods?.includes(method)) return ORDER_COPY.stale;
  // No reply could go out (cap missing, paused or spent): no order is placed without its answer.
  if (!(await capRoom(c))) return null;
  const { count } = await c.scope((tx) =>
    tx.waMenuSession.updateMany({
      where: {
        conversationId: c.conversationId,
        orderQuoteId: quoteId,
        orderDraftExpiresAt: { gt: c.now },
        OR: [{ orderDraftState: { in: ['OPEN', 'UNKNOWN'] } }, { orderDraftState: 'PLACING', orderDraftClaimedAt: { lte: new Date(c.now.getTime() - RECLAIM_MS) } }],
      },
      data: { orderDraftState: 'PLACING', orderDraftClaimedAt: c.now },
    }),
  );
  if (count === 0) return staleText(await read(c), quoteId, c.now);
  // UNKNOWN is claimed again at once (its own call already answered; an n8n retry still running is safe: HD's key wa:<quoteId>).
  const mine: Session = { ...s, state: 'PLACING', claimedAt: c.now };

  const r = await ask(c, 'place', {
    customer: customer(c, d),
    mode: d.mode,
    ...(d.mode === 'NEW' ? { productId: d.productId, quantity: d.quantity } : {}),
    quoteId,
    placeBy: new Date(c.now.getTime() + PLACE_BY_MS).toISOString(),
    method,
    expectedTotal: d.total,
    expectedDelivery: d.expectedDelivery,
  });
  const fromPlacing = (data: Prisma.WaMenuSessionUpdateManyMutationInput) =>
    c.scope((tx) => tx.waMenuSession.updateMany({ where: { conversationId: c.conversationId, orderQuoteId: quoteId, orderDraftState: 'PLACING' }, data }));
  switch (r.kind) {
    case 'PLACED':
      await end(c, mine, 'PLACED', [], { quoteId, orderNumber: r.orderNumber, method: r.method });
      return placedText(r, c.web, d.expectedDelivery);
    case 'QUOTE_CHANGED':
    case 'QUOTE': {
      // Nothing was placed: the same summary id (HD's key) carries the new figures under the next revision, so the old summary's pay buttons stop.
      const next: Draft = { ...d, rev: (d.rev ?? 0) + 1, total: r.quote.total, expectedDelivery: r.quote.expectedDelivery, methods: r.quote.methods };
      const { count: kept } = await fromPlacing({ orderDraft: next as unknown as Prisma.InputJsonValue, orderDraftState: 'OPEN', orderDraftExpiresAt: new Date(c.now.getTime() + DRAFT_MS) });
      // Dropped meanwhile (CS took the chat, STOP): it stays dropped and the bot stays quiet.
      if (kept === 0) return null;
      return { out: summaryOut(r.quote, quoteId, next.rev!, c.web, c.now, true), keep: true };
    }
    case 'EXPIRED': {
      // HD answered after placeBy (slow, or a clock off): nothing was written; a new tap is a new claim.
      await fromPlacing({ orderDraftState: 'OPEN' });
      if (expiredAlarms.admit('place') !== null) await (c.deps.alarm ?? sendAlarm)('WhatsApp nomor 2: hydromart-digital answered an order with EXPIRED (it answered after placeBy: slow, or a clock is off). No order was written; the customer was asked to tap again.').catch(() => undefined);
      return ORDER_COPY.placeExpired;
    }
    case 'ERROR':
    case 'CATALOG':
      await fromPlacing({ orderDraftState: 'UNKNOWN', orderDraftExpiresAt: new Date(c.now.getTime() + DRAFT_MS) });
      return ORDER_COPY.unknown;
    case 'NEED_LOCATION':
    case 'NO_PREVIOUS_ORDER':
      return restart(c, mine);
    default:
      return refused(c, mine, quoteId, r);
  }
}

/** BATAL: an open draft is dropped; a claim still in flight waits out RECLAIM_MS; otherwise the order cancel flow. */
export async function batal(c: OrderCtx): Promise<Reply> {
  const s = await read(c);
  if (s && s.state === 'OPEN') {
    // A pay tap claimed it since it was read: that place call is in flight.
    if (!(await end(c, s, 'CANCELLED'))) return ORDER_COPY.wait;
    if (live(s, c.now)) return ORDER_COPY.draftCancelled;
  } else if (s && (s.state === 'PLACING' || s.state === 'UNKNOWN')) {
    if (s.claimedAt && c.now.getTime() - s.claimedAt.getTime() < RECLAIM_MS) return ORDER_COPY.wait;
    // Past RECLAIM_MS any place call is over (placed or not): the order list below tells which.
    if (!(await end(c, s, 'CANCELLED'))) return ORDER_COPY.wait;
  }
  const asked = await c.scope((tx) =>
    tx.waMessage.count({ where: { direction: 'OUT', sender: 'BOT', createdAt: { gte: c.hourAgo }, conversation: { contactId: c.contactId }, body: { contains: ORDER_COPY.cancelHeader } } }),
  );
  if (asked >= CANCEL_LOOKUPS_PER_HOUR) return ORDER_COPY.cancelTooOften;
  const found = await lookupOrders(c.deps.n8n, c.phone, c.deps.fetchImpl);
  if (found.kind !== 'ok') return `${ORDER_COPY.cancelHeader}\n${ORDER_COPY.cancelReadError}`;
  return { out: [cancelOffer(found.orders, Math.floor(c.now.getTime() / 60_000))] };
}

/** Adds the ids of queued lines that repeat the draft's personal data (a summary) to the open draft. */
export async function keepIds(scope: Scope, conversationId: string, ids: readonly string[]): Promise<void> {
  if (ids.length === 0) return;
  await scope(async (tx) => {
    const row = await tx.waMenuSession.findUnique({ where: { conversationId }, select: { orderDraft: true, orderDraftState: true } });
    const raw = row?.orderDraft as Record<string, unknown> | null | undefined;
    if (!row || !raw || typeof raw.step !== 'string' || (row.orderDraftState !== 'OPEN' && row.orderDraftState !== 'PLACING' && row.orderDraftState !== 'UNKNOWN')) {
      // The draft ended before its summary was stored: empty the summary now.
      await scrub(tx, conversationId, ids);
      return;
    }
    await tx.waMenuSession.update({ where: { conversationId }, data: { orderDraft: { ...raw, msgIds: [...idsOf(raw), ...ids] } as Prisma.InputJsonValue } });
  });
}

/** MENU while a draft is open: the draft ends, so the next digit is a menu choice, not a quantity. */
export async function endOpenDraft(c: OrderCtx): Promise<void> {
  const s = await read(c);
  if (s?.state === 'OPEN') await end(c, s, 'CANCELLED');
}
