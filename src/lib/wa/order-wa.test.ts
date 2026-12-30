import { describe, expect, it } from 'vitest';
import { interactiveError, type InteractiveSpec } from './meta';
import {
  belowMinimum,
  cancelConfirm,
  cancelOffer,
  cancellable,
  cancelText,
  CANCEL_KINDS,
  deliveryLine,
  locationBody,
  locationRequest,
  ORDER_COPY,
  orderWeb,
  placedText,
  productList,
  qtyButtons,
  readCancel,
  readLocation,
  readResult,
  readTap,
  RECEIPT_AT,
  receiptHint,
  REFUSALS,
  refusalText,
  summaryOut,
  summaryText,
  tapId,
  typedAddress,
  typedQty,
  wordOf,
  type Quote,
} from './order-wa';
import type { OrderView } from './orders';

const Q = '0b6f7c1e-2a3d-4e5f-8a9b-0c1d2e3f4a5b';
// Tuesday 2026-12-01 10:00 WIB.
const NOW = new Date('2026-12-01T03:00:00Z');
const WEB = 'https://hydromart-digital.com';
const rawQuote = (over: Record<string, unknown> = {}) => ({
  kind: 'QUOTE',
  depot: { name: 'Depot Jatiwaringin' },
  items: [{ productId: 'p1', name: 'Galon 19L', quantity: 2, unitPrice: 19000, lineTotal: 38000 }],
  subtotal: 38000,
  deliveryFee: 5000,
  discount: 0,
  total: 43000,
  delivery: { kind: 'ASAP' },
  expectedDelivery: 'ASAP',
  methods: ['CASH', 'QRIS'],
  address: { line: 'Jl. Melati 5 RT 02/03', landmark: 'pagar hijau' },
  openOrders: { count: 0, latest: null },
  consent: { text: 'Dengan menekan tombol bayar, kamu setuju dengan Syarat dan Kebijakan Privasi.', stopped: false },
  ...over,
});
const quoteOf = (over: Record<string, unknown> = {}): Quote => {
  const r = readResult(rawQuote(over));
  if (r.kind !== 'QUOTE') throw new Error('quote fixture');
  return r.quote;
};
const fits = (o: string | InteractiveSpec) => (typeof o === 'string' ? o.length <= 4096 : interactiveError(o) === null);
const order = (over: Partial<OrderView> = {}): OrderView => ({
  orderNumber: 'HM-20261201-000001',
  items: [{ name: 'Galon 19L', quantity: 2 }],
  total: 43000,
  paymentStatus: 'PENDING',
  status: 'CREATED',
  depot: 'Depot Jatiwaringin',
  deliveryWindow: null,
  scheduledFor: null,
  waPaymentMethod: 'CASH',
  ...over,
});

describe('orderWeb', () => {
  it('is on only with the flag and an https web address, and gives its origin', () => {
    expect(orderWeb({})).toBeNull();
    expect(orderWeb({ WA2_ORDER_ENABLED: 'true' })).toBeNull();
    expect(orderWeb({ WA2_ORDER_ENABLED: 'true', HYDROMART_WEB_URL: 'http://hydromart-digital.com' })).toBeNull();
    expect(orderWeb({ WA2_ORDER_ENABLED: 'true', HYDROMART_WEB_URL: 'https://u:p@hydromart-digital.com' })).toBeNull();
    expect(orderWeb({ WA2_ORDER_ENABLED: 'false', HYDROMART_WEB_URL: WEB })).toBeNull();
    expect(orderWeb({ WA2_ORDER_ENABLED: ' TRUE ', HYDROMART_WEB_URL: `${WEB}/x?y=1` })).toBe(WEB);
    expect(orderWeb({ WA2_ORDER_ENABLED: '1', HYDROMART_WEB_URL: WEB })).toBe(WEB);
  });
});

describe('readResult', () => {
  it('reads a quote field by field', () => {
    const q = quoteOf({ discount: 2000, openOrders: { count: 2, latest: { orderNumber: 'HM-1', total: 19000 } }, methods: ['QRIS', 'QRIS'] });
    expect(q).toMatchObject({ depot: 'Depot Jatiwaringin', total: 43000, deliveryFee: 5000, discount: 2000, expectedDelivery: 'ASAP', methods: ['QRIS'], openOrders: { count: 2, latest: { orderNumber: 'HM-1', total: 19000 } } });
    expect(readResult(rawQuote({ kind: 'QUOTE_CHANGED' })).kind).toBe('QUOTE_CHANGED');
    expect(quoteOf({ delivery: { kind: 'SLOT', at: '2026-12-02T02:00:00.000Z', window: '09.00-11.00' } }).delivery).toEqual({ kind: 'SLOT', at: '2026-12-02T02:00:00.000Z', window: '09.00-11.00' });
  });
  it('turns any shape it does not know into ERROR, never a guess', () => {
    for (const bad of [
      null,
      'x',
      {},
      { kind: 'SOMETHING' },
      rawQuote({ total: -1 }),
      rawQuote({ total: '43000' }),
      rawQuote({ items: [] }),
      rawQuote({ methods: ['CASH', 'TRANSFER'] }),
      rawQuote({ delivery: { kind: 'SLOT', at: 'besok' } }),
      rawQuote({ consent: { text: 'x' } }),
      rawQuote({ address: { line: '' } }),
      { kind: 'CATALOG', depot: { name: 'D' }, products: [] },
      { kind: 'CATALOG', depot: { name: 'D' }, products: [{ productId: 'p', name: 'G', unitPrice: null }] },
      { kind: 'PLACED', orderNumber: 'HM-1', method: 'CASH', total: 1, updates: 'MAYBE' },
      { kind: 'PLACED', orderNumber: 'HM-1', method: 'CASH', total: 1, updates: 'RECORDED', trackingToken: 'short' },
    ]) {
      expect(readResult(bad), JSON.stringify(bad)).toEqual({ kind: 'ERROR' });
    }
  });
  it('reads the catalog, the placed order and every other kind', () => {
    expect(readResult({ kind: 'CATALOG', depot: { name: 'D' }, products: [{ productId: 'p', name: 'Galon', unitPrice: 19000 }] })).toEqual({ kind: 'CATALOG', depot: 'D', products: [{ productId: 'p', name: 'Galon', unitPrice: 19000 }] });
    expect(readResult({ kind: 'PLACED', orderNumber: 'HM-1', trackingToken: 'a'.repeat(32), method: 'QRIS', total: 43000, updates: 'STOPPED' })).toEqual({ kind: 'PLACED', orderNumber: 'HM-1', trackingToken: 'a'.repeat(32), method: 'QRIS', total: 43000, updates: 'STOPPED' });
    expect(readResult({ kind: 'PLACED', orderNumber: 'HM-1', trackingToken: null, method: 'CASH', total: 0, updates: 'FAILED' })).toMatchObject({ kind: 'PLACED', trackingToken: null });
    expect(readResult({ kind: 'BELOW_MINIMUM', minimum: 20000 })).toEqual({ kind: 'BELOW_MINIMUM', minimum: 20000 });
    expect(readResult({ kind: 'BELOW_MINIMUM' })).toEqual({ kind: 'BELOW_MINIMUM', minimum: null });
    for (const kind of ['EXPIRED', 'NO_PREVIOUS_ORDER', 'NEED_LOCATION', ...REFUSALS]) expect(readResult({ kind })).toEqual({ kind });
  });
  it('reads a cancel answer, else ERROR', () => {
    for (const kind of CANCEL_KINDS) expect(readCancel({ kind, orderNumber: 'HM-1', method: 'QRIS' })).toEqual({ kind, orderNumber: 'HM-1', method: 'QRIS' });
    expect(readCancel({ kind: 'CANCELLED', orderNumber: 'HM-1', method: null })).toEqual({ kind: 'CANCELLED', orderNumber: 'HM-1', method: null });
    expect(readCancel({ kind: 'CANCELLED' })).toEqual({ kind: 'ERROR' });
    expect(readCancel({ kind: 'ERROR', orderNumber: 'HM-1' })).toEqual({ kind: 'ERROR' });
    expect(readCancel(null)).toEqual({ kind: 'ERROR' });
  });
});

describe('what the customer sends back', () => {
  it('reads every button id it makes, and nothing else', () => {
    expect(readTap(tapId.pay(Q, 'CASH', 0))).toEqual({ kind: 'PAY', quoteId: Q, method: 'CASH', rev: 0 });
    expect(readTap(tapId.pay(Q, 'QRIS', 0))).toEqual({ kind: 'PAY', quoteId: Q, method: 'QRIS', rev: 0 });
    expect(readTap(tapId.edit(Q))).toEqual({ kind: 'EDIT', quoteId: Q });
    expect(readTap(tapId.product(Q, 9))).toEqual({ kind: 'PRODUCT', quoteId: Q, index: 9 });
    expect(readTap(tapId.qty(Q, 20))).toEqual({ kind: 'QTY', quoteId: Q, quantity: 20 });
    expect(readTap(tapId.pick('HM-20261201-000001', 29433780))).toEqual({ kind: 'CANCEL_PICK', orderNumber: 'HM-20261201-000001', minute: 29433780 });
    expect(readTap(tapId.yes('HM-1', 5))).toEqual({ kind: 'CANCEL_YES', orderNumber: 'HM-1', minute: 5 });
    expect(readTap(tapId.no('HM-1'))).toEqual({ kind: 'CANCEL_NO', orderNumber: 'HM-1' });
    for (const bad of ['ord:cod:x', `ord:p:${Q}:10`, `ord:q:${Q}:0`, `ord:q:${Q}:21`, `ord:cod:${Q.toUpperCase()}`, 'ord:cy:hm-1:5', 'ord:cn:HM 1', 'opt:cap:R100', `ord:cod:${Q}`, `ord:cod:${Q}:1000`, `ord:edit:${Q}:1`]) expect(readTap(bad), bad).toBeNull();
  });
  it('stores and reads a pin, and refuses one off the map', () => {
    expect(locationBody(-6.2512345678, 106.92)).toBe('loc:-6.2512346,106.92');
    expect(locationBody(0, 0)).toBe('loc:0,0');
    expect(locationBody(91, 0)).toBeNull();
    expect(locationBody(Number.NaN, 0)).toBeNull();
    expect(readLocation('loc:-6.2512346,106.92')).toEqual({ lat: -6.2512346, lng: 106.92 });
    expect(readLocation('loc:0,0')).toEqual({ lat: 0, lng: 0 });
    for (const bad of ['loc:-91,0', 'loc:0,181', 'loc:a,b', 'loc:1', 'ord:cod:1']) expect(readLocation(bad), bad).toBeNull();
  });
  it('folds a word, reads a quantity and an address', () => {
    expect(wordOf(' batal! ')).toBe('BATAL');
    expect(wordOf('ｐｅｓａｎ')).toBe('PESAN');
    expect(wordOf('batal pesanan')).toBe('BATAL PESANAN');
    expect([typedQty('1'), typedQty(' 20 '), typedQty('０５'), typedQty('0'), typedQty('21'), typedQty('2 galon'), typedQty('')]).toEqual([1, 20, 5, null, null, null, null]);
    expect(typedAddress('  Jl. Melati 5\n RT 02/03  ')).toBe('Jl. Melati 5 RT 02/03');
    expect(typedAddress('Jl. Mel')).toBeNull();
    expect(typedAddress('x'.repeat(201))).toBeNull();
    expect(typedAddress('x'.repeat(200))).toHaveLength(200);
  });
});

describe('the words', () => {
  it('fits every interactive message it builds inside Meta limits', () => {
    const products = Array.from({ length: 12 }, (_, i) => ({ productId: `p${i}`, name: `Air Mineral Galon Isi Ulang Premium ${i}`, unitPrice: 19000 + i }));
    const list = productList(Q, 'Depot Jatiwaringin', products);
    expect(list.type === 'list' && list.rows).toHaveLength(10);
    const many = Array.from({ length: 12 }, (_, i) => order({ orderNumber: `HM-20261201-0000${10 + i}` }));
    for (const spec of [list, qtyButtons(Q, 'x'.repeat(2000)), locationRequest(), cancelConfirm('HM-1', 1), cancelOffer([order()], 1), cancelOffer(many, 1)] as InteractiveSpec[]) {
      expect(interactiveError(spec), JSON.stringify(spec).slice(0, 80)).toBeNull();
    }
  });
  it('sends one summary message when it fits, and the text then short buttons when it does not', () => {
    const one = summaryOut(quoteOf(), Q, 0, WEB, NOW);
    expect(one).toHaveLength(1);
    expect(one.every(fits)).toBe(true);
    const text = (one[0] as { text: string }).text;
    expect(text).toContain('Total: Rp43.000');
    expect(text).toContain('Ongkir: Rp5.000');
    expect(text).not.toContain('Diskon');
    expect(text).toContain(`Syarat: ${WEB}/syarat-ketentuan`);
    expect(text).toContain(`Privasi: ${WEB}/kebijakan-privasi`);
    expect(text).toContain('Ketik BATAL kalau tidak jadi. Ringkasan berlaku 15 menit.');
    expect((one[0] as { buttons: { id: string; title: string }[] }).buttons).toEqual([
      { id: tapId.pay(Q, 'CASH', 0), title: 'Bayar di tempat' },
      { id: tapId.pay(Q, 'QRIS', 0), title: 'Bayar QRIS' },
      { id: tapId.edit(Q), title: 'Ubah pesanan' },
    ]);
    // 6 products, a 255-letter address and landmark, a long consent sentence: four lines, "+2", cut address, two messages.
    const long = quoteOf({
      items: Array.from({ length: 6 }, (_, i) => ({ name: `Galon ${'x'.repeat(60)} ${i}`, quantity: 20, lineTotal: 380000 })),
      address: { line: 'A'.repeat(255), landmark: 'B'.repeat(255) },
      consent: { text: 'K'.repeat(560), stopped: false },
      methods: ['QRIS'],
      discount: 1000,
    });
    const two = summaryOut(long, Q, 0, WEB, NOW);
    expect(two).toHaveLength(2);
    expect(two.every(fits)).toBe(true);
    expect(two[0]).toContain('+2 produk lain');
    expect(two[0]).toContain('Diskon: -Rp1.000');
    expect(two[0]).not.toContain('A'.repeat(121));
    expect(two[0]).not.toContain('B'.repeat(61));
    expect((two[1] as { buttons: unknown[] }).buttons).toEqual([{ id: tapId.pay(Q, 'QRIS', 0), title: 'Bayar QRIS' }, { id: tapId.edit(Q), title: 'Ubah pesanan' }]);
  });
  it('shows the STOP line instead of the consent sentence, other running orders, and a changed summary', () => {
    const t = summaryText(quoteOf({ consent: { text: 'SETUJU', stopped: true }, openOrders: { count: 2, latest: { orderNumber: 'HM-9', total: 19000 } } }), WEB, NOW, true);
    expect(t.startsWith(ORDER_COPY.changed)).toBe(true);
    expect(t).not.toContain('SETUJU');
    expect(t).toContain('pernah balas STOP');
    expect(t).toContain('Pesanan lain yang masih berjalan: 2 (terbaru HM-9, Rp19.000).');
  });
  it('says when it delivers: as soon as possible, or the slot day and window', () => {
    expect(deliveryLine(quoteOf(), NOW)).toBe('Waktu antar: secepatnya, selama depot buka.');
    expect(deliveryLine(quoteOf({ delivery: { kind: 'SLOT', at: '2026-12-01T09:00:00.000Z', window: '16.00-18.00' } }), NOW)).toContain('diantar hari ini 16.00-18.00');
    expect(deliveryLine(quoteOf({ delivery: { kind: 'SLOT', at: '2026-12-02T02:00:00.000Z', window: null } }), NOW)).toContain('diantar besok mulai 09.00');
    expect(deliveryLine(quoteOf({ delivery: { kind: 'SLOT', at: '2026-12-04T02:00:00.000Z', window: '09.00-11.00' } }), NOW)).toMatch(/diantar Jumat, 4 Des 09\.00-11\.00/);
  });
  it('answers a placed order: cash, QRIS with its deadline, the status promise only when recorded', () => {
    const placed = { kind: 'PLACED' as const, orderNumber: 'HM-1', trackingToken: 'a'.repeat(32), method: 'CASH' as const, total: 43000, updates: 'RECORDED' as const };
    const cash = placedText(placed, WEB, 'ASAP');
    expect(cash).toContain('Bayar tunai ke kurir Rp43.000.');
    expect(cash).toContain(`Lacak: ${WEB}/track?token=${'a'.repeat(32)}`);
    expect(cash).toContain('Kabar pesanan dikirim ke WhatsApp ini.');
    expect(cash.endsWith(ORDER_COPY.cancelHint)).toBe(true);
    const qris = placedText({ ...placed, method: 'QRIS', updates: 'STOPPED' }, WEB, 'ASAP');
    expect(qris).toContain('Bayar QRIS Rp43.000 lalu unggah bukti bayar di');
    expect(qris).toContain('dalam 60 menit');
    expect(qris).not.toContain('Kabar pesanan');
    expect(placedText({ ...placed, method: 'QRIS', updates: 'FAILED' }, WEB, '2026-12-02T02:00:00.000Z')).toContain('sebelum jam antar dimulai');
    expect(placedText({ ...placed, trackingToken: null }, WEB, 'ASAP')).toContain('Lacak lewat menu 2');
    expect(placedText({ ...placed, method: 'QRIS', trackingToken: null }, WEB, 'ASAP')).toContain('Untuk bayar QRIS, ketik 4 untuk CS.');
  });
  it('reads the order and the upload link back from its own QRIS answer, and from no other line', () => {
    const placed = { kind: 'PLACED' as const, orderNumber: 'HM-20261201-1000001', trackingToken: 'a'.repeat(32), method: 'QRIS' as const, total: 9000, updates: 'RECORDED' as const };
    const qris = placedText(placed, WEB, 'ASAP');
    expect(qris).toContain(RECEIPT_AT);
    const hint = receiptHint(qris);
    expect(hint).toContain(`bukti bayar pesanan HM-20261201-1000001, unggah di ${WEB}/track?token=${'a'.repeat(32)}\n`);
    expect(hint).toContain('pilih 4 untuk CS');
    expect(receiptHint(placedText(placed, WEB, '2026-12-02T02:00:00.000Z'))).toBe(hint);
    expect(receiptHint(placedText({ ...placed, method: 'CASH' }, WEB, 'ASAP'))).toBeNull();
    expect(receiptHint(placedText({ ...placed, trackingToken: null }, WEB, 'ASAP'))).toBeNull();
    expect(receiptHint(null)).toBeNull();
  });
  it('has a sentence for every refusal and every cancel answer', () => {
    for (const kind of [...REFUSALS, 'NO_PREVIOUS_ORDER'] as const) expect(refusalText(kind).length).toBeGreaterThan(10);
    expect(belowMinimum(20000)).toContain('(Rp20.000)');
    expect(belowMinimum(null)).not.toContain('(');
    expect(cancelText({ kind: 'CANCELLED', orderNumber: 'HM-1', method: 'CASH' })).toBe('Pesanan HM-1 dibatalkan.');
    expect(cancelText({ kind: 'CANCELLED', orderNumber: 'HM-1', method: 'QRIS' })).toContain('Kalau sudah terlanjur bayar');
    expect(cancelText({ kind: 'ALREADY_CANCELLED', orderNumber: 'HM-1', method: null })).toBe('Pesanan HM-1 sudah dibatalkan.');
    expect(cancelText({ kind: 'TOO_LATE', orderNumber: 'HM-1', method: 'CASH' })).toContain('Kurir sudah ditugaskan');
    expect(cancelText({ kind: 'NEEDS_CS', orderNumber: 'HM-1', method: 'QRIS' })).toContain('sudah dibayar atau bukti bayarnya sudah terkirim');
    expect(cancelText({ kind: 'NOT_WA_ORDER', orderNumber: 'HM-1', method: null })).toContain('dibuat lewat aplikasi');
    expect(cancelText({ kind: 'NOT_FOUND', orderNumber: 'HM-1', method: null })).toBe(ORDER_COPY.cancelNotFound);
    expect(cancelText({ kind: 'ACCOUNT_BLOCKED', orderNumber: 'HM-1', method: null })).toBe(ORDER_COPY.cancelBlocked);
    expect(cancelText({ kind: 'ERROR' })).toBe(ORDER_COPY.cancelUnknown);
  });
});

describe('BATAL offers', () => {
  it('offers only unpaid WhatsApp orders before a courier', () => {
    expect(cancellable(order())).toBe(true);
    expect(cancellable(order({ status: 'PREPARING', waPaymentMethod: 'QRIS' }))).toBe(true);
    expect(cancellable(order({ waPaymentMethod: null }))).toBe(false);
    expect(cancellable(order({ status: 'DRIVER_ASSIGNED' }))).toBe(false);
    expect(cancellable(order({ paymentStatus: 'PAID' }))).toBe(false);
  });
  it('no order, one, several, more than ten, and a paid one named but never offered; every reply starts with the header', () => {
    const none = cancelOffer([order({ waPaymentMethod: null })], 7);
    expect(none).toBe(`${ORDER_COPY.cancelHeader}\n${ORDER_COPY.cancelNone}`);
    const paidOnly = cancelOffer([order({ paymentStatus: 'PAID', orderNumber: 'HM-P' })], 7);
    expect(paidOnly).toBe(`${ORDER_COPY.cancelHeader}\nPesanan HM-P sudah dibayar. Untuk membatalkan dan mengembalikan dana, ketik 4 untuk CS.`);
    const one = cancelOffer([order({ paymentStatus: 'PAID', orderNumber: 'HM-P' }), order({ items: [{ name: 'G', quantity: 2 }, { name: 'H', quantity: 1 }] })], 7) as InteractiveSpec & { type: 'buttons' };
    expect(one.text.startsWith(`${ORDER_COPY.cancelHeader}\nBatalkan pesanan HM-20261201-000001 (Rp43.000, 3 item)?`)).toBe(true);
    expect(one.text).toContain('HM-P sudah dibayar');
    expect(one.buttons).toEqual([{ id: tapId.yes('HM-20261201-000001', 7), title: 'Ya, batalkan' }, { id: tapId.no('HM-20261201-000001'), title: 'Tidak' }]);
    const many = cancelOffer(Array.from({ length: 12 }, (_, i) => order({ orderNumber: `HM-${i}` })), 7) as InteractiveSpec & { type: 'list' };
    expect(many.text.startsWith(ORDER_COPY.cancelHeader)).toBe(true);
    expect(many.text).toContain('+2 lainnya, ketik 4 untuk CS.');
    expect(many.rows.map((r) => r.id)).toEqual(Array.from({ length: 10 }, (_, i) => tapId.pick(`HM-${i}`, 7)));
    expect(many.rows[0]).toMatchObject({ title: 'HM-0', description: 'Rp43.000 · 2 item' });
  });
  it('never puts the header on a line that is not a lookup answer (the hourly count reads it)', () => {
    const others = [...Object.entries(ORDER_COPY).filter(([k]) => k !== 'cancelHeader').map(([, v]) => v), JSON.stringify(cancelConfirm('HM-1', 1)), cancelText({ kind: 'CANCELLED', orderNumber: 'HM-1', method: 'QRIS' })];
    for (const line of others) expect(line).not.toContain(ORDER_COPY.cancelHeader);
  });
});
