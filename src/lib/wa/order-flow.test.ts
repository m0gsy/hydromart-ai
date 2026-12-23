import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Prisma, type PrismaClient } from '@/generated/prisma/client';

// One conversation's menu session row and the message bodies, in memory; `where` is matched the way Postgres would
// (`not` leaves NULL out), so the claim's conditions are tested, not mocked away.
type Row = Record<string, unknown>;
const store: { session: Row | null; bodies: Map<string, string | null>; cap: Row | null; counter: Row | null; asked: number } = { session: null, bodies: new Map(), cap: null, counter: null, asked: 0 };
const value = (v: unknown) => (v === Prisma.DbNull ? null : v);
function matches(row: Row, where: Record<string, unknown>): boolean {
  return Object.entries(where).every(([k, cond]) => {
    if (k === 'OR') return (cond as Record<string, unknown>[]).some((c) => matches(row, c));
    const v = row[k] as never;
    if (cond !== null && typeof cond === 'object' && !(cond instanceof Date)) {
      const c = cond as { in?: unknown[]; not?: unknown; gt?: Date; lt?: Date; lte?: Date };
      if (c.in && !c.in.includes(v)) return false;
      if ('not' in c && (v === null || v === undefined || v === c.not)) return false;
      if (c.gt && !(v !== null && (v as Date) > c.gt)) return false;
      if (c.lt && !(v !== null && (v as Date) < c.lt)) return false;
      if (c.lte && !(v !== null && (v as Date) <= c.lte)) return false;
      return true;
    }
    if (cond instanceof Date) return (v as unknown) instanceof Date && (v as Date).getTime() === cond.getTime();
    return v === cond;
  });
}
const apply = (row: Row, data: Row) => Object.assign(row, Object.fromEntries(Object.entries(data).map(([k, v]) => [k, value(v)])));
const tx = {
  waMenuSession: {
    findUnique: vi.fn(async () => (store.session ? structuredClone(store.session) : null)),
    findMany: vi.fn(async ({ where }: { where: Row }) => (store.session && matches(store.session, where) ? [structuredClone(store.session)] : [])),
    upsert: vi.fn(async ({ create, update }: { create: Row; update: Row }) => {
      store.session = store.session ? apply(store.session, update) : apply({ orderDraft: null, orderDraftState: null, orderQuoteId: null, orderDraftExpiresAt: null, orderDraftClaimedAt: null }, create);
    }),
    update: vi.fn(async ({ data }: { data: Row }) => apply(store.session!, data)),
    updateMany: vi.fn(async ({ where, data }: { where: Row; data: Row }) => {
      if (!store.session || !matches(store.session, where)) return { count: 0 };
      apply(store.session, data);
      return { count: 1 };
    }),
  },
  waMessage: {
    updateMany: vi.fn(async ({ where }: { where: { id: { in: string[] } } }) => {
      for (const id of where.id.in) store.bodies.set(id, null);
      return { count: where.id.in.length };
    }),
    count: vi.fn(async () => store.asked),
  },
  waCap: { findUnique: vi.fn(async () => store.cap) },
  waCostCounter: { findUnique: vi.fn(async () => store.counter) },
};
vi.mock('@/lib/legal-entity-scope', () => ({ withLegalEntities: (_db: unknown, _ids: unknown, work: (t: unknown) => unknown) => work(tx) }));
const { callWaOrder, lookupOrders } = vi.hoisted(() => ({ callWaOrder: vi.fn(), lookupOrders: vi.fn() }));
vi.mock('./orders-client', () => ({ callWaOrder, lookupOrders }));

import { waConfig } from './config';
import { batal, dropDraft, endOpenDraft, keepIds, orderTap, orderText, purgeDrafts, scrubStrayPin, startOrder, type OrderCtx, type Said } from './order-flow';
import { cancelOffer, locationRequest, ORDER_COPY, tapId } from './order-wa';

const cfgR = waConfig({
  WA2_ENABLED: 'true',
  WA2_ACCESS_TOKEN: 'A'.repeat(40),
  WA2_APP_SECRET: 's'.repeat(40),
  WA2_VERIFY_TOKEN: 'v'.repeat(40),
  WA2_PHONE_NUMBER_ID: '555666777',
  WA2_WABA_ID: '100200300',
  WA2_GRAPH_VERSION: 'v21.0',
  WA2_LEGAL_ENTITY_ID: '33333333-4444-4555-8666-777777777777',
});
const CONV = '00000000-0000-4000-8000-0000000000c1';
const T0 = new Date('2026-12-01T03:00:00Z');
const WEB = 'https://hydromart-digital.com';
const alarm = vi.fn(async () => undefined);
const scope = <T,>(work: (t: never) => Promise<T>) => work(tx as never);
const ctx = (at = T0, messageId = 'in-1'): OrderCtx => ({
  deps: { db: {} as PrismaClient, cfg: cfgR, n8n: { origin: 'http://n8n:5678', token: 't'.repeat(40) }, alarm },
  scope: scope as OrderCtx['scope'],
  conversationId: CONV,
  legalEntityId: '33333333-4444-4555-8666-777777777777',
  contactId: '00000000-0000-4000-8000-0000000000d1',
  phone: '6281234567890',
  name: 'Budi',
  messageId,
  now: at,
  hourAgo: new Date(at.getTime() - 3_600_000),
  web: WEB,
});
const later = (s: number) => new Date(T0.getTime() + s * 1000);
const quote = (over: Record<string, unknown> = {}) => ({
  kind: 'QUOTE',
  depot: { name: 'Depot Jatiwaringin' },
  items: [{ productId: 'p1', name: 'Galon 19L', quantity: 2, unitPrice: 19000, lineTotal: 38000 }],
  deliveryFee: 5000,
  discount: 0,
  total: 43000,
  delivery: { kind: 'ASAP' },
  expectedDelivery: 'ASAP',
  methods: ['CASH', 'QRIS'],
  address: { line: 'Jl. Melati 5', landmark: null },
  openOrders: { count: 0, latest: null },
  consent: { text: 'Setuju.', stopped: false },
  ...over,
});
const placed = (method = 'CASH', total = 43000) => ({ kind: 'PLACED', orderNumber: 'HM-20261201-000001', trackingToken: 'a'.repeat(32), method, total, updates: 'RECORDED' });
const quoteId = () => store.session?.orderQuoteId as string;
const draft = () => store.session?.orderDraft as Record<string, unknown> | null;
const said = (r: unknown) => r as Said;
const callsOf = (call: string) => callWaOrder.mock.calls.filter((c) => c[1] === call);

beforeEach(() => {
  vi.clearAllMocks();
  store.session = null;
  store.bodies = new Map([['out-1', 'ringkasan'], ['loc-1', 'loc:-6.25,106.92'], ['addr-1', 'Jl. Melati 5 RT 02/03 pagar hijau']]);
  store.cap = { monthlyMessages: 1500, paused: false, rateIdr: null, monthlyCostIdr: null };
  store.counter = { messages: 10, costIdr: 0 };
  store.asked = 0;
});

describe('Pesan lagi', () => {
  it('quotes the last order, places it once on a pay tap, then empties the summary and answers old taps from the order number', async () => {
    callWaOrder.mockResolvedValueOnce(quote());
    const first = said(await startOrder(ctx()));
    expect(callWaOrder).toHaveBeenCalledWith(expect.anything(), 'quote', { customer: { msisdn: '6281234567890', name: 'Budi' }, mode: 'REPEAT' }, undefined);
    expect(first.keep).toBe(true);
    expect(first.out).toHaveLength(1);
    expect(store.session).toMatchObject({ orderDraftState: 'OPEN', orderDraftExpiresAt: later(900) });
    expect(draft()).toMatchObject({ mode: 'REPEAT', step: 'SUMMARY', total: 43000, expectedDelivery: 'ASAP', methods: ['CASH', 'QRIS'] });
    await keepIds(scope as OrderCtx['scope'], CONV, ['out-1']);
    expect(draft()?.msgIds).toEqual(['out-1']);

    callWaOrder.mockResolvedValueOnce(placed());
    const q = quoteId();
    const reply = await orderTap(ctx(later(30)), tapId.pay(q, 'CASH', 0));
    expect(callsOf('place')[0]?.[2]).toEqual({ customer: { msisdn: '6281234567890', name: 'Budi' }, mode: 'REPEAT', quoteId: q, placeBy: later(150).toISOString(), method: 'CASH', expectedTotal: 43000, expectedDelivery: 'ASAP' });
    expect(reply).toContain('Pesanan HM-20261201-000001 tercatat');
    expect(store.session).toMatchObject({ orderDraftState: 'PLACED', orderDraft: { orderNumber: 'HM-20261201-000001', method: 'CASH' }, orderQuoteId: q });
    expect(store.bodies.get('out-1')).toBeNull();

    expect(await orderTap(ctx(later(40)), tapId.pay(q, 'QRIS', 0))).toBe('Pesanan HM-20261201-000001 sudah tercatat. Ketik 2 untuk cek status.');
    expect(callsOf('place')).toHaveLength(1);
  });

  it('a tap while another claim is younger than 180 s waits; an older claim (a worker died) is taken again', async () => {
    callWaOrder.mockResolvedValueOnce(quote());
    await startOrder(ctx());
    const q = quoteId();
    store.session!.orderDraftState = 'PLACING';
    store.session!.orderDraftClaimedAt = later(10);
    expect(await orderTap(ctx(later(100)), tapId.pay(q, 'CASH', 0))).toBe(ORDER_COPY.claimed);
    expect(callsOf('place')).toHaveLength(0);
    callWaOrder.mockResolvedValueOnce(placed());
    expect(await orderTap(ctx(later(190)), tapId.pay(q, 'CASH', 0))).toContain('tercatat');
    expect(callsOf('place')).toHaveLength(1);
  });

  it('an unknown answer leaves UNKNOWN and the same tap again places (HD replays by quoteId)', async () => {
    callWaOrder.mockResolvedValueOnce(quote());
    await startOrder(ctx());
    const q = quoteId();
    callWaOrder.mockResolvedValueOnce(null);
    expect(await orderTap(ctx(later(10)), tapId.pay(q, 'CASH', 0))).toBe(ORDER_COPY.unknown);
    expect(store.session).toMatchObject({ orderDraftState: 'UNKNOWN', orderDraftExpiresAt: later(910) });
    callWaOrder.mockResolvedValueOnce(placed());
    expect(await orderTap(ctx(later(20)), tapId.pay(q, 'CASH', 0))).toContain('tercatat');
    expect(callsOf('place').map((c) => (c[2] as { quoteId: string }).quoteId)).toEqual([q, q]);
  });

  it('a changed price shows the new summary under the same id; the next tap sends the new total', async () => {
    callWaOrder.mockResolvedValueOnce(quote());
    await startOrder(ctx());
    const q = quoteId();
    callWaOrder.mockResolvedValueOnce(quote({ kind: 'QUOTE_CHANGED', total: 45000, methods: ['CASH'] }));
    const r = said(await orderTap(ctx(later(10)), tapId.pay(q, 'CASH', 0)));
    expect((r.out[0] as { text: string }).text.startsWith(ORDER_COPY.changed)).toBe(true);
    expect(store.session).toMatchObject({ orderDraftState: 'OPEN', orderQuoteId: q });
    expect(draft()).toMatchObject({ total: 45000, methods: ['CASH'] });
    // The new summary's buttons carry revision 1; a button left on the old one places nothing.
    expect((r.out[0] as { buttons: { id: string }[] }).buttons[0]?.id).toBe(tapId.pay(q, 'CASH', 1));
    expect(await orderTap(ctx(later(15)), tapId.pay(q, 'CASH', 0))).toBe(ORDER_COPY.newerSummary);
    expect(await orderTap(ctx(later(20)), tapId.pay(q, 'QRIS', 1))).toBe(ORDER_COPY.stale);
    expect(callsOf('place')).toHaveLength(1);
    callWaOrder.mockResolvedValueOnce(placed('CASH', 45000));
    await orderTap(ctx(later(30)), tapId.pay(q, 'CASH', 1));
    expect((callsOf('place')[1]?.[2] as { expectedTotal: number }).expectedTotal).toBe(45000);
  });

  it('EXPIRED raises one alarm, writes nothing and asks for one more tap', async () => {
    callWaOrder.mockResolvedValueOnce(quote());
    await startOrder(ctx());
    callWaOrder.mockResolvedValueOnce({ kind: 'EXPIRED' });
    expect(await orderTap(ctx(later(10)), tapId.pay(quoteId(), 'CASH', 0))).toBe(ORDER_COPY.placeExpired);
    expect(store.session?.orderDraftState).toBe('OPEN');
    expect(alarm).toHaveBeenCalledOnce();
  });

  it('a refusal at place ends the draft and empties its messages', async () => {
    callWaOrder.mockResolvedValueOnce(quote());
    await startOrder(ctx());
    await keepIds(scope as OrderCtx['scope'], CONV, ['out-1']);
    const q = quoteId();
    callWaOrder.mockResolvedValueOnce({ kind: 'DEPOT_CLOSED' });
    expect(await orderTap(ctx(later(10)), tapId.pay(q, 'CASH', 0))).toContain('tutup');
    expect(store.session).toMatchObject({ orderDraftState: 'CANCELLED', orderDraft: null, orderQuoteId: q });
    expect(store.bodies.get('out-1')).toBeNull();
    expect(await orderTap(ctx(later(20)), tapId.pay(q, 'CASH', 0))).toBe(ORDER_COPY.draftCancelledTap);
  });

  it('places nothing without room for its answer (no cap row, paused, count or cost spent), nor on an expired summary', async () => {
    callWaOrder.mockResolvedValueOnce(quote());
    await startOrder(ctx());
    const q = quoteId();
    for (const [cap, counter] of [
      [null, null],
      [{ monthlyMessages: 1500, paused: true, rateIdr: null, monthlyCostIdr: null }, null],
      [{ monthlyMessages: 10, paused: false, rateIdr: null, monthlyCostIdr: null }, { messages: 10, costIdr: 0 }],
      [{ monthlyMessages: 1500, paused: false, rateIdr: 400, monthlyCostIdr: 1000 }, { messages: 2, costIdr: 800 }],
    ] as const) {
      store.cap = cap as Row | null;
      store.counter = counter as Row | null;
      expect(await orderTap(ctx(later(10)), tapId.pay(q, 'CASH', 0))).toBeNull();
    }
    expect(store.session?.orderDraftState).toBe('OPEN');
    store.cap = { monthlyMessages: 1500, paused: false, rateIdr: 400, monthlyCostIdr: 1000 };
    store.counter = { messages: 1, costIdr: 400 };
    expect(await orderTap(ctx(later(901)), tapId.pay(q, 'CASH', 0))).toBe(ORDER_COPY.expired);
    expect(callsOf('place')).toHaveLength(0);
  });

  it('a last order that cannot be repeated says why and asks for a location; an outage says busy and keeps no draft', async () => {
    for (const kind of ['REPEAT_TOO_LARGE', 'BELOW_MINIMUM', 'PRODUCT_UNAVAILABLE']) {
      callWaOrder.mockResolvedValueOnce({ kind });
      const r = said(await startOrder(ctx()));
      expect(r.out[0]).toContain('tidak bisa diulang');
      expect(r.out[1]).toEqual(locationRequest());
      expect(draft()).toMatchObject({ mode: 'NEW', step: 'LOCATION' });
    }
    store.session = null;
    callWaOrder.mockResolvedValueOnce(null);
    expect(await startOrder(ctx())).toBe(ORDER_COPY.busy);
    expect(store.session).toBeNull();
    callWaOrder.mockResolvedValueOnce({ kind: 'ACCOUNT_BLOCKED' });
    expect(await startOrder(ctx())).toContain('belum bisa memesan');
  });

  it('PESAN while a claim is in flight does not start a second order', async () => {
    callWaOrder.mockResolvedValueOnce(quote());
    await startOrder(ctx());
    store.session!.orderDraftState = 'PLACING';
    store.session!.orderDraftClaimedAt = later(5);
    expect(await startOrder(ctx(later(60)))).toBe(ORDER_COPY.claimed);
    expect(callWaOrder).toHaveBeenCalledOnce();
  });

  it('BATAL that read an open draft just before a pay tap claimed it waits, and leaves the claim alone', async () => {
    callWaOrder.mockResolvedValueOnce(quote());
    await startOrder(ctx());
    const stale = structuredClone(store.session);
    store.session!.orderDraftState = 'PLACING';
    store.session!.orderDraftClaimedAt = later(5);
    tx.waMenuSession.findUnique.mockResolvedValueOnce(stale);
    expect(await batal(ctx(later(6)))).toBe(ORDER_COPY.wait);
    expect(store.session).toMatchObject({ orderDraftState: 'PLACING', orderDraftClaimedAt: later(5) });
  });

  it('a changed price that comes back after CS took the chat does not bring the draft back', async () => {
    callWaOrder.mockResolvedValueOnce(quote());
    await startOrder(ctx());
    const q = quoteId();
    callWaOrder.mockImplementationOnce(async () => {
      await dropDraft(tx as never, CONV);
      return quote({ kind: 'QUOTE_CHANGED', total: 45000 });
    });
    expect(await orderTap(ctx(later(10)), tapId.pay(q, 'CASH', 0))).toBeNull();
    expect(store.session).toMatchObject({ orderDraft: null, orderDraftState: null, orderQuoteId: null });
  });

  it('a last order gone by the time it is placed says start again, not "cancelled"', async () => {
    callWaOrder.mockResolvedValueOnce(quote());
    await startOrder(ctx());
    callWaOrder.mockResolvedValueOnce({ kind: 'NO_PREVIOUS_ORDER' });
    expect(await orderTap(ctx(later(10)), tapId.pay(quoteId(), 'CASH', 0))).toBe(ORDER_COPY.restart);
    expect(store.session?.orderDraftState).toBe('CANCELLED');
  });
});

describe('Pesan baru', () => {
  it('location, product, quantity, address, summary, QRIS: each step in order, and the pin and address are emptied once placed', async () => {
    callWaOrder.mockResolvedValueOnce({ kind: 'NO_PREVIOUS_ORDER' });
    expect(said(await startOrder(ctx())).out).toEqual([locationRequest()]);
    // The address typed a step early: the hint answers, and the line is emptied with the draft.
    expect(await orderText(ctx(later(5), 'typed-1'), 'Jl. Melati 5')).toBe(ORDER_COPY.locationHint);

    callWaOrder.mockResolvedValueOnce({ kind: 'CATALOG', depot: { name: 'Depot Jatiwaringin' }, products: [{ productId: 'p1', name: 'Galon 19L', unitPrice: 19000 }] });
    const q = quoteId();
    const list = said(await orderTap(ctx(later(10), 'loc-1'), 'loc:-6.25,106.92'));
    expect(callsOf('catalog')[0]?.[2]).toEqual({ customer: { msisdn: '6281234567890', name: 'Budi', location: { lat: -6.25, lng: 106.92 } } });
    expect((list.out[0] as { rows: { id: string }[] }).rows[0]?.id).toBe(tapId.product(q, 0));
    expect(draft()).toMatchObject({ step: 'PRODUCT', msgIds: ['typed-1', 'loc-1'] });
    expect(await orderText(ctx(later(12), 'typed-2'), '2')).toBe(ORDER_COPY.pickHint);
    expect(await orderTap(ctx(later(14)), tapId.product(q, 5))).toBe(ORDER_COPY.stale);

    expect(said(await orderTap(ctx(later(15)), tapId.product(q, 0))).out[0]).toMatchObject({ type: 'buttons', buttons: [{ id: tapId.qty(q, 1) }, { id: tapId.qty(q, 2) }, { id: tapId.qty(q, 3) }] });
    expect(await orderText(ctx(later(20), 'typed-3'), '25')).toBe(ORDER_COPY.qtyHint);
    expect(await orderText(ctx(later(25)), '4')).toBe(ORDER_COPY.askAddress);
    expect(await orderText(ctx(later(30), 'typed-4'), 'pendek')).toBe(ORDER_COPY.addressHint);

    callWaOrder.mockResolvedValueOnce(quote({ expectedDelivery: '2026-12-02T02:00:00.000Z', delivery: { kind: 'SLOT', at: '2026-12-02T02:00:00.000Z', window: '09.00-11.00' } }));
    const summary = said(await orderText(ctx(later(35), 'addr-1'), 'Jl. Melati 5 RT 02/03 pagar hijau'));
    expect(callsOf('quote')[1]?.[2]).toEqual({ customer: { msisdn: '6281234567890', name: 'Budi', location: { lat: -6.25, lng: 106.92 }, address: 'Jl. Melati 5 RT 02/03 pagar hijau' }, mode: 'NEW', productId: 'p1', quantity: 4 });
    expect(summary.keep).toBe(true);
    expect(await orderText(ctx(later(36)), '2')).toBeUndefined();

    callWaOrder.mockResolvedValueOnce(placed('QRIS'));
    const done = await orderTap(ctx(later(40)), tapId.pay(q, 'QRIS', 0));
    expect(callsOf('place')[0]?.[2]).toMatchObject({ mode: 'NEW', productId: 'p1', quantity: 4, method: 'QRIS', expectedDelivery: '2026-12-02T02:00:00.000Z', customer: { location: { lat: -6.25, lng: 106.92 }, address: 'Jl. Melati 5 RT 02/03 pagar hijau' } });
    expect(done).toContain('sebelum jam antar dimulai');
    for (const id of ['typed-1', 'loc-1', 'typed-2', 'typed-3', 'typed-4', 'addr-1']) expect(store.bodies.get(id)).toBeNull();
  });

  it('Ubah pesanan starts over from the location under a new id; the old summary buttons stop working', async () => {
    callWaOrder.mockResolvedValueOnce(quote());
    await startOrder(ctx());
    const old = quoteId();
    expect(said(await orderTap(ctx(later(5)), tapId.edit(old))).out).toEqual([locationRequest()]);
    expect(quoteId()).not.toBe(old);
    expect(draft()).toMatchObject({ mode: 'NEW', step: 'LOCATION' });
    expect(await orderTap(ctx(later(6)), tapId.pay(old, 'CASH', 0))).toBe(ORDER_COPY.stale);
  });

  it('a pin nobody asked for is emptied at once; an out-of-area pin ends the draft and is emptied too', async () => {
    expect(await orderTap(ctx(T0, 'loc-1'), 'loc:-6.25,106.92')).toBe(ORDER_COPY.strayLocation);
    expect(store.bodies.get('loc-1')).toBeNull();
    store.bodies.set('loc-1', 'loc:-6.25,106.92');
    callWaOrder.mockResolvedValueOnce({ kind: 'NEED_LOCATION' });
    await startOrder(ctx());
    callWaOrder.mockResolvedValueOnce({ kind: 'OUT_OF_AREA' });
    expect(await orderTap(ctx(later(5), 'loc-1'), 'loc:-6.25,106.92')).toContain('di luar jangkauan');
    expect(store.session?.orderDraftState).toBe('CANCELLED');
    expect(store.bodies.get('loc-1')).toBeNull();
  });
});

describe('BATAL', () => {
  it('drops an open draft and empties it', async () => {
    callWaOrder.mockResolvedValueOnce(quote());
    await startOrder(ctx());
    await keepIds(scope as OrderCtx['scope'], CONV, ['out-1']);
    expect(await batal(ctx(later(5)))).toBe(ORDER_COPY.draftCancelled);
    expect(store.session?.orderDraftState).toBe('CANCELLED');
    expect(store.bodies.get('out-1')).toBeNull();
    expect(lookupOrders).not.toHaveBeenCalled();
  });

  it('waits out a claim younger than 180 s, then cancels the draft and reads the orders', async () => {
    callWaOrder.mockResolvedValueOnce(quote());
    await startOrder(ctx());
    for (const state of ['PLACING', 'UNKNOWN']) {
      store.session!.orderDraftState = state;
      store.session!.orderDraftClaimedAt = later(10);
      expect(await batal(ctx(later(189)))).toBe(ORDER_COPY.wait);
    }
    lookupOrders.mockResolvedValueOnce({ kind: 'ok', orders: [] });
    expect(await batal(ctx(later(190)))).toEqual({ out: [cancelOffer([], Math.floor(later(190).getTime() / 60_000))] });
    expect(store.session?.orderDraftState).toBe('CANCELLED');
  });

  it('with no draft: the offer from the order list, 3 reads an hour, and a failed read never says "none"', async () => {
    const orders = [{ orderNumber: 'HM-1', items: [{ name: 'G', quantity: 1 }], total: 19000, paymentStatus: 'PENDING', status: 'CREATED', depot: null, deliveryWindow: null, scheduledFor: null, waPaymentMethod: 'CASH' }];
    lookupOrders.mockResolvedValueOnce({ kind: 'ok', orders });
    const r = said(await batal(ctx()));
    expect(lookupOrders).toHaveBeenCalledWith(expect.anything(), '6281234567890', undefined);
    expect(r.out[0]).toMatchObject({ type: 'buttons', buttons: [{ id: tapId.yes('HM-1', Math.floor(T0.getTime() / 60_000)) }, { id: tapId.no('HM-1') }] });
    expect(tx.waMessage.count).toHaveBeenCalledWith({ where: expect.objectContaining({ direction: 'OUT', sender: 'BOT', body: { contains: ORDER_COPY.cancelHeader } }) });
    lookupOrders.mockResolvedValueOnce({ kind: 'error' });
    expect(await batal(ctx())).toBe(`${ORDER_COPY.cancelHeader}\n${ORDER_COPY.cancelReadError}`);
    store.asked = 3;
    expect(await batal(ctx())).toBe(ORDER_COPY.cancelTooOften);
    expect(lookupOrders).toHaveBeenCalledTimes(2);
  });

  it('confirms within 15 minutes: yes cancels through HD, no keeps it, a row pick asks again, old buttons expire', async () => {
    const minute = Math.floor(T0.getTime() / 60_000);
    callWaOrder.mockResolvedValueOnce({ kind: 'CANCELLED', orderNumber: 'HM-1', method: 'QRIS' });
    expect(await orderTap(ctx(later(60)), tapId.yes('HM-1', minute))).toContain('Pesanan HM-1 dibatalkan. Kalau sudah terlanjur bayar');
    expect(callsOf('cancel')[0]?.[2]).toEqual({ orderNumber: 'HM-1', customer: { msisdn: '6281234567890' } });
    callWaOrder.mockResolvedValueOnce(null);
    expect(await orderTap(ctx(later(60)), tapId.yes('HM-1', minute))).toBe(ORDER_COPY.cancelUnknown);
    expect(await orderTap(ctx(later(16 * 60)), tapId.yes('HM-1', minute))).toBe(ORDER_COPY.cancelExpired);
    expect(await orderTap(ctx(), tapId.yes('HM-1', minute + 5))).toBe(ORDER_COPY.cancelExpired);
    expect(said(await orderTap(ctx(later(120)), tapId.pick('HM-1', minute))).out[0]).toMatchObject({ type: 'buttons', buttons: [{ id: tapId.yes('HM-1', minute + 2) }, { id: tapId.no('HM-1') }] });
    expect(await orderTap(ctx(), tapId.no('HM-1'))).toBe(ORDER_COPY.cancelKept);
    store.cap = null;
    expect(await orderTap(ctx(later(60)), tapId.yes('HM-1', minute))).toBeNull();
    expect(callsOf('cancel')).toHaveLength(2);
  });
});

describe('the draft ends', () => {
  it('when CS takes the chat, MENU is typed, the sweep finds it expired, or its summary was stored too late', async () => {
    callWaOrder.mockResolvedValueOnce(quote());
    await startOrder(ctx());
    await keepIds(scope as OrderCtx['scope'], CONV, ['out-1']);
    await dropDraft(tx as never, CONV);
    expect(store.session).toMatchObject({ orderDraft: null, orderDraftState: null, orderQuoteId: null });
    expect(store.bodies.get('out-1')).toBeNull();
    await dropDraft(tx as never, CONV);
    expect(tx.waMessage.updateMany).toHaveBeenCalledOnce();

    callWaOrder.mockResolvedValueOnce(quote());
    await startOrder(ctx());
    await endOpenDraft(ctx(later(5)));
    expect(store.session?.orderDraftState).toBe('CANCELLED');
    store.session!.orderDraftState = 'PLACING';
    await endOpenDraft(ctx(later(6)));
    expect(store.session?.orderDraftState).toBe('PLACING');

    // The sweep leaves a young claim alone, empties anything else past its time.
    store.session!.orderDraftClaimedAt = later(900);
    store.session!.orderDraftExpiresAt = later(901);
    store.session!.orderDraft = { step: 'SUMMARY', msgIds: ['addr-1'] };
    expect(await purgeDrafts({ db: {} as PrismaClient, cfg: cfgR, now: () => later(1000) })).toBe(0);
    expect(await purgeDrafts({ db: {} as PrismaClient, cfg: cfgR, now: () => later(1100) })).toBe(1);
    expect(store.session).toMatchObject({ orderDraft: null, orderDraftState: null });
    expect(store.bodies.get('addr-1')).toBeNull();
    expect(await purgeDrafts({ db: {} as PrismaClient, cfg: waConfig({}), now: () => later(1100) })).toBe(0);

    // A summary whose draft ended before its id was stored is emptied straight away.
    store.bodies.set('out-1', 'ringkasan');
    await keepIds(scope as OrderCtx['scope'], CONV, ['out-1']);
    expect(store.bodies.get('out-1')).toBeNull();
  });
});

describe('scrubStrayPin', () => {
  it('empties a pin the draft did not take, and keeps the one it did', async () => {
    callWaOrder.mockResolvedValueOnce({ kind: 'NO_PREVIOUS_ORDER' });
    await startOrder(ctx());
    callWaOrder.mockResolvedValueOnce({ kind: 'CATALOG', depot: { name: 'Depot Jatiwaringin' }, products: [{ productId: 'p1', name: 'Galon 19L', unitPrice: 19000 }] });
    await orderTap(ctx(later(10), 'loc-1'), 'loc:-6.25,106.92');
    await scrubStrayPin(tx as never, CONV, 'loc-1');
    expect(store.bodies.get('loc-1')).toBe('loc:-6.25,106.92');
    await scrubStrayPin(tx as never, CONV, 'loc-2');
    expect(store.bodies.get('loc-2')).toBeNull();
    store.session = null;
    await scrubStrayPin(tx as never, CONV, 'loc-3');
    expect(store.bodies.get('loc-3')).toBeNull();
  });
});
