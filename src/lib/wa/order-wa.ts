import { wibDate } from '@/lib/read/format';
import type { InteractiveSpec } from './meta';
import type { OrderView } from './orders';

/**
 * AI-1 (WA ordering, plan v3): the pure half of ordering gallons over number 2. Every word the bot says
 * about an order, the button ids it reads back, and the reading of HD's answers (relayed by n8n) field by
 * field. No database, no clock of its own, no network: order-flow.ts does those.
 *
 * Button ids never carry personal data: a summary's id (quoteId, a UUID the bot made), an order number,
 * a row index, a quantity, a minute.
 */
type Env = Record<string, string | undefined>;
export type Method = 'CASH' | 'QRIS';
export type Out = string | InteractiveSpec;

/** WA2_ORDER_ENABLED, and the hydromart-digital web origin the links point to; ordering is off unless both are set. */
export function orderWeb(env: Env = process.env): string | null {
  if (!['true', '1'].includes((env.WA2_ORDER_ENABLED ?? '').trim().toLowerCase())) return null;
  try {
    const u = new URL((env.HYDROMART_WEB_URL ?? '').trim());
    return u.protocol === 'https:' && u.username === '' && u.password === '' ? u.origin : null;
  } catch {
    return null;
  }
}

/** A draft and each confirm button live 15 minutes. */
export const DRAFT_MS = 15 * 60_000;
export const MAX_QTY = 20;

// ---- HD's answers --------------------------------------------------------------------------------

export type Product = { productId: string; name: string; unitPrice: number };
export type Quote = {
  depot: string;
  items: { name: string; quantity: number; lineTotal: number }[];
  deliveryFee: number;
  discount: number;
  total: number;
  delivery: { kind: 'ASAP' } | { kind: 'SLOT'; at: string; window: string | null };
  expectedDelivery: string;
  methods: Method[];
  address: { line: string; landmark: string | null };
  openOrders: { count: number; latest: { orderNumber: string; total: number } | null };
  consent: { text: string; stopped: boolean };
};
/** The answers that end a draft with one sentence (order-flow.ts says it and closes the draft). */
export const REFUSALS = ['ACCOUNT_BLOCKED', 'OUT_OF_AREA', 'DEPOT_NOT_ENABLED', 'DEPOT_ON_HOLD', 'DEPOT_CLOSED', 'PRODUCT_UNAVAILABLE', 'REPEAT_TOO_LARGE', 'PAYMENT_UNAVAILABLE', 'ALREADY_CANCELLED'] as const;
export type Refusal = (typeof REFUSALS)[number];
export type WaResult =
  | { kind: 'QUOTE' | 'QUOTE_CHANGED'; quote: Quote }
  | { kind: 'CATALOG'; depot: string; products: Product[] }
  | { kind: 'PLACED'; orderNumber: string; trackingToken: string | null; method: Method; total: number; updates: 'RECORDED' | 'STOPPED' | 'FAILED' }
  | { kind: 'BELOW_MINIMUM'; minimum: number | null }
  | { kind: 'EXPIRED' | 'NO_PREVIOUS_ORDER' | 'NEED_LOCATION' | Refusal }
  /** Anything unknown: n8n or HD down, a timeout, a shape we do not know. Never read as an answer. */
  | { kind: 'ERROR' };
export const CANCEL_KINDS = ['CANCELLED', 'ALREADY_CANCELLED', 'TOO_LATE', 'NEEDS_CS', 'NOT_WA_ORDER', 'NOT_FOUND', 'ACCOUNT_BLOCKED'] as const;
export type CancelResult = { kind: (typeof CANCEL_KINDS)[number]; orderNumber: string; method: Method | null } | { kind: 'ERROR' };

const obj = (v: unknown): Record<string, unknown> | null => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const text = (v: unknown, max: number): string | null => (typeof v === 'string' && v.trim() !== '' && v.length <= max ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim() : null);
const money = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v < 1e10 ? Math.round(v) : null);
const method = (v: unknown): Method | null => (v === 'CASH' || v === 'QRIS' ? v : null);
const ERROR = { kind: 'ERROR' } as const;

function quoteOf(o: Record<string, unknown>): Quote | null {
  const depot = text(obj(o.depot)?.name, 120);
  const items = Array.isArray(o.items) ? o.items.map(obj) : null;
  const delivery = obj(o.delivery);
  const address = obj(o.address);
  const open = obj(o.openOrders);
  const consent = obj(o.consent);
  const total = money(o.total);
  const expectedDelivery = text(o.expectedDelivery, 40);
  const methods = Array.isArray(o.methods) ? o.methods.map(method) : null;
  if (!depot || !items || items.length === 0 || !delivery || !address || !consent || total === null || !expectedDelivery || !methods || methods.some((m) => m === null)) return null;
  const lines = items.map((i) => ({ name: text(i?.name, 120), quantity: Number(i?.quantity), lineTotal: money(i?.lineTotal) }));
  if (lines.some((l) => !l.name || !Number.isInteger(l.quantity) || l.quantity < 1 || l.lineTotal === null)) return null;
  const at = text(delivery.at, 40);
  const when: Quote['delivery'] | null = delivery.kind === 'ASAP' ? { kind: 'ASAP' } : delivery.kind === 'SLOT' && at && !Number.isNaN(Date.parse(at)) ? { kind: 'SLOT', at, window: text(delivery.window, 40) } : null;
  const line = text(address.line, 300);
  const consentText = text(consent.text, 600);
  if (!when || !line || !consentText || typeof consent.stopped !== 'boolean') return null;
  const latest = obj(open?.latest);
  const latestNumber = text(latest?.orderNumber, 40);
  const latestTotal = money(latest?.total);
  return {
    depot,
    items: lines as Quote['items'],
    deliveryFee: money(o.deliveryFee) ?? 0,
    discount: money(o.discount) ?? 0,
    total,
    delivery: when,
    expectedDelivery,
    methods: [...new Set(methods as Method[])],
    address: { line, landmark: text(address.landmark, 300) },
    openOrders: { count: Number.isInteger(open?.count) && (open?.count as number) > 0 ? (open?.count as number) : 0, latest: latestNumber && latestTotal !== null ? { orderNumber: latestNumber, total: latestTotal } : null },
    consent: { text: consentText, stopped: consent.stopped },
  };
}

/** HD's catalog, quote or place answer, read field by field; a shape we do not know is ERROR, never a guess. */
export function readResult(raw: unknown): WaResult {
  const o = obj(raw);
  const kind = o?.kind;
  if (!o || typeof kind !== 'string') return ERROR;
  if (kind === 'QUOTE' || kind === 'QUOTE_CHANGED') {
    const quote = quoteOf(o);
    return quote ? { kind, quote } : ERROR;
  }
  if (kind === 'CATALOG') {
    const depot = text(obj(o.depot)?.name, 120);
    const products = (Array.isArray(o.products) ? o.products : []).slice(0, 10).map((p) => {
      const r = obj(p);
      const productId = text(r?.productId, 64);
      const name = text(r?.name, 120);
      const unitPrice = money(r?.unitPrice);
      return productId && name && unitPrice !== null ? { productId, name, unitPrice } : null;
    });
    return depot && products.length > 0 && products.every((p) => p !== null) ? { kind, depot, products: products as Product[] } : ERROR;
  }
  if (kind === 'PLACED') {
    const orderNumber = text(o.orderNumber, 40);
    const m = method(o.method);
    const total = money(o.total);
    const updates = o.updates === 'RECORDED' || o.updates === 'STOPPED' || o.updates === 'FAILED' ? o.updates : null;
    const token = o.trackingToken === null || o.trackingToken === undefined ? null : typeof o.trackingToken === 'string' && /^[A-Za-z0-9_-]{16,64}$/.test(o.trackingToken) ? o.trackingToken : undefined;
    return orderNumber && m && total !== null && updates && token !== undefined ? { kind, orderNumber, trackingToken: token, method: m, total, updates } : ERROR;
  }
  if (kind === 'BELOW_MINIMUM') return { kind, minimum: money(o.minimum) };
  if (kind === 'EXPIRED' || kind === 'NO_PREVIOUS_ORDER' || kind === 'NEED_LOCATION' || (REFUSALS as readonly string[]).includes(kind)) return { kind: kind as Refusal };
  return ERROR;
}

export function readCancel(raw: unknown): CancelResult {
  const o = obj(raw);
  const kind = (CANCEL_KINDS as readonly unknown[]).includes(o?.kind) ? (o!.kind as CancelResult['kind']) : null;
  const orderNumber = text(o?.orderNumber, 40);
  if (!kind || !orderNumber) return ERROR;
  return { kind, orderNumber, method: method(o?.method) };
}

// ---- what the customer sends back -----------------------------------------------------------------

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const NUMBER = '[A-Z0-9-]{1,40}';
export type Tap =
  | { kind: 'PAY'; quoteId: string; method: Method; rev: number }
  | { kind: 'EDIT'; quoteId: string }
  | { kind: 'PRODUCT'; quoteId: string; index: number }
  | { kind: 'QTY'; quoteId: string; quantity: number }
  | { kind: 'CANCEL_PICK' | 'CANCEL_YES'; orderNumber: string; minute: number }
  | { kind: 'CANCEL_NO'; orderNumber: string };

export const tapId = {
  // `rev`: the summary's revision under the same id (a changed price re-sends it); a button from an older one is refused.
  pay: (q: string, m: Method, rev: number) => `ord:${m === 'CASH' ? 'cod' : 'qris'}:${q}:${rev}`,
  edit: (q: string) => `ord:edit:${q}`,
  product: (q: string, i: number) => `ord:p:${q}:${i}`,
  qty: (q: string, n: number) => `ord:q:${q}:${n}`,
  pick: (no: string, minute: number) => `ord:cx:${no}:${minute}`,
  yes: (no: string, minute: number) => `ord:cy:${no}:${minute}`,
  no: (no: string) => `ord:cn:${no}`,
};

/** A tapped `ord:` id, or null for anything else (an id from another flow, or one somebody typed by hand). */
export function readTap(id: string): Tap | null {
  let m = new RegExp(`^ord:edit:(${UUID})$`).exec(id);
  if (m) return { kind: 'EDIT', quoteId: m[1]! };
  m = new RegExp(`^ord:(cod|qris):(${UUID}):(\\d{1,3})$`).exec(id);
  if (m) return { kind: 'PAY', quoteId: m[2]!, method: m[1]! === 'cod' ? 'CASH' : 'QRIS', rev: Number(m[3]!) };
  m = new RegExp(`^ord:(p|q):(${UUID}):(\\d{1,2})$`).exec(id);
  if (m) {
    const n = Number(m[3]!);
    if (m[1]! === 'p') return n < 10 ? { kind: 'PRODUCT', quoteId: m[2]!, index: n } : null;
    return n >= 1 && n <= MAX_QTY ? { kind: 'QTY', quoteId: m[2]!, quantity: n } : null;
  }
  m = new RegExp(`^ord:(cx|cy):(${NUMBER}):(\\d{1,12})$`).exec(id);
  if (m) return { kind: m[1]! === 'cx' ? 'CANCEL_PICK' : 'CANCEL_YES', orderNumber: m[2]!, minute: Number(m[3]!) };
  m = new RegExp(`^ord:cn:(${NUMBER})$`).exec(id);
  return m ? { kind: 'CANCEL_NO', orderNumber: m[1]! } : null;
}

/** A shared location as number 2 stores it (`loc:<lat>,<lng>`, inbound.ts), or null. */
export function readLocation(body: string): { lat: number; lng: number } | null {
  const m = /^loc:(-?\d{1,3}(?:\.\d{1,8})?),(-?\d{1,3}(?:\.\d{1,8})?)$/.exec(body);
  if (!m) return null;
  const lat = Number(m[1]);
  const lng = Number(m[2]);
  return Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : null;
}
export const locationBody = (lat: number, lng: number): string | null => (Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? `loc:${lat.toFixed(7).replace(/\.?0+$/, '')},${lng.toFixed(7).replace(/\.?0+$/, '')}` : null);

/** A whole-message word, folded as the STOP matcher folds it (keywords.ts). */
export const wordOf = (t: string): string => t.normalize('NFKC').toUpperCase().replace(/[^\p{L}\p{N}\s]/gu, '').replace(/\s+/g, ' ').trim();

/** A typed quantity, 1 to 20, or null. */
export function typedQty(t: string): number | null {
  const n = t.normalize('NFKC').trim();
  return /^\d{1,2}$/.test(n) && Number(n) >= 1 && Number(n) <= MAX_QTY ? Number(n) : null;
}

/** The typed address (one message: street, number, RT/RW and a landmark), collapsed to one line; null outside 10-200 letters. */
export function typedAddress(t: string): string | null {
  const a = t.normalize('NFKC').replace(/\s+/g, ' ').trim();
  return a.length >= 10 && a.length <= 200 ? a : null;
}

// ---- the words ------------------------------------------------------------------------------------

const idr = (n: number): string => `Rp${new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 }).format(n)}`;
const cut = (s: string, max: number): string => (s.length <= max ? s : `${s.slice(0, max - 3).trimEnd()}...`);
const cs = 'ketik 4 untuk CS';

export const ORDER_COPY = {
  off: 'Pesan galon lewat WhatsApp belum tersedia. Pesan lewat aplikasi Hydromart, atau ketik 4 untuk CS.',
  busy: 'Sistem sedang sibuk, coba lagi beberapa menit. Atau ketik 4 untuk CS.',
  askLocation: 'Kirim lokasi pengantaran dengan tombol di bawah. Lokasi dipakai untuk mencari depot terdekat.',
  locationHint: 'Kirim lokasi lewat tombol Kirim lokasi, atau dari HP: lampiran (ikon klip) > Lokasi. Ketik BATAL kalau tidak jadi, atau MENU untuk pilihan lain.',
  strayLocation: 'Untuk memesan galon, ketik PESAN dulu. Ketik MENU untuk pilihan lain.',
  pickHint: 'Pilih produk dari daftar di atas. Ketik BATAL kalau tidak jadi, atau MENU untuk pilihan lain.',
  askQty: 'Berapa banyak? Pilih tombol, atau ketik angka 1 sampai 20.',
  qtyHint: 'Ketik angka 1 sampai 20. Ketik BATAL kalau tidak jadi, atau MENU untuk pilihan lain.',
  askAddress: 'Tulis alamat lengkap dan patokan dalam satu pesan, 10 sampai 200 huruf. Contoh: Jl. Melati 5 RT 02/03, pagar hijau dekat masjid.',
  addressHint: 'Alamat harus 10 sampai 200 huruf, dalam satu pesan. Coba tulis lagi. Ketik BATAL kalau tidak jadi, atau MENU untuk pilihan lain.',
  changed: 'Harga, cara bayar, atau waktu antar berubah. Ini ringkasan terbaru:',
  claimed: 'Pesanan dari ringkasan ini sedang diproses. Tunggu sebentar, atau ketik 2 untuk cek status.',
  unknown: 'Belum pasti tercatat. Ketuk tombol yang sama lagi, atau ketik 2 untuk cek status.',
  expired: 'Ringkasan ini sudah kedaluwarsa. Ketik PESAN untuk pesan lagi, atau 2 untuk cek status.',
  stale: 'Ringkasan ini sudah tidak berlaku. Ketik PESAN untuk pesan lagi.',
  newerSummary: 'Ringkasan ini sudah diganti. Pakai tombol di ringkasan terbaru.',
  restart: 'Pesanan ini tidak bisa dilanjutkan. Ketik PESAN untuk mulai lagi, atau 4 untuk CS.',
  draftCancelledTap: 'Ringkasan ini sudah dibatalkan. Ketik PESAN untuk pesan lagi.',
  placeExpired: 'Pesanan belum tercatat karena waktu proses habis. Ketuk tombol bayar sekali lagi.',
  tooLong: 'Ringkasan pesanan tidak bisa ditampilkan. Ketik 4 untuk CS, kami bantu catat pesananmu.',
  draftCancelled: 'Oke, pesanan tidak jadi dibuat.',
  wait: 'Pesanan masih diproses. Tunggu 3 menit, lalu ketik BATAL lagi.',
  cancelHint: 'Mau batal? Ketik BATAL sebelum kurir ditugaskan.',
  // Every reply after a BATAL lookup starts with this line: the hourly limit counts them by it (order-flow.ts).
  cancelHeader: 'Batal pesanan',
  cancelNone: `Tidak ada pesanan WA yang bisa dibatalkan lewat bot. Kalau kurir sudah ditugaskan, ${cs}. Pesanan aplikasi dibatalkan dari aplikasi Hydromart.`,
  cancelReadError: `Pesanan belum bisa dibaca. Coba lagi beberapa menit, atau ${cs}.`,
  cancelTooOften: `Terlalu sering. Coba lagi nanti, atau ${cs}.`,
  cancelPickText: 'Pilih pesanan yang mau dibatalkan:',
  cancelExpired: 'Konfirmasi sudah kedaluwarsa. Ketik BATAL lagi.',
  cancelKept: 'Oke, pesanan tetap berjalan.',
  cancelNotFound: 'Pesanan tidak ditemukan. Ketik 2 untuk cek status.',
  cancelBlocked: 'Ketik 4 untuk CS.',
  cancelUnknown: 'Belum pasti dibatalkan. Ketik 2 untuk cek status, lalu BATAL lagi bila perlu.',
} as const;

const REFUSAL_WORDS: Record<Refusal | 'NO_PREVIOUS_ORDER', string> = {
  ACCOUNT_BLOCKED: `Nomor ini belum bisa memesan lewat WhatsApp. Silakan ${cs}.`,
  OUT_OF_AREA: 'Lokasi ini di luar jangkauan depot Hydromart. Ketik 3 untuk melihat depot, atau 4 untuk CS.',
  DEPOT_NOT_ENABLED: `Depot terdekat belum menerima pesanan lewat WhatsApp. Pesan lewat aplikasi Hydromart, atau ${cs}.`,
  DEPOT_ON_HOLD: `Depot terdekat sedang tidak menerima pesanan. Coba lagi nanti, atau ${cs}.`,
  DEPOT_CLOSED: `Depot terdekat tutup beberapa hari ke depan. Coba lagi nanti, atau ${cs}.`,
  PRODUCT_UNAVAILABLE: 'Produk ini sedang tidak tersedia. Ketik PESAN untuk memilih lagi.',
  REPEAT_TOO_LARGE: `Pesanan terakhirmu lebih dari 20 per produk, jadi tidak bisa diulang lewat bot. Silakan ${cs}.`,
  PAYMENT_UNAVAILABLE: `Depot belum bisa menerima pembayaran untuk pesanan ini. Silakan ${cs}.`,
  ALREADY_CANCELLED: 'Pesanan dari ringkasan ini sudah dibatalkan. Ketik PESAN untuk pesan lagi.',
  NO_PREVIOUS_ORDER: 'Belum ada pesanan sebelumnya di nomor ini.',
};
export const refusalText = (kind: Refusal | 'NO_PREVIOUS_ORDER'): string => REFUSAL_WORDS[kind];
export const belowMinimum = (minimum: number | null): string => `Pesanan belum mencapai minimum depot${minimum === null ? '' : ` (${idr(minimum)})`}. Ketik PESAN untuk ubah pesanan.`;

/** The location request (Meta's location_request_message). */
export const locationRequest = (): InteractiveSpec => ({ type: 'location', text: ORDER_COPY.askLocation });

export const productList = (quoteId: string, depot: string, products: readonly Product[]): InteractiveSpec => ({
  type: 'list',
  text: cut(`Produk dari ${depot}. Harga per item; harga akhir (promo, ongkir) ada di ringkasan.`, 1024),
  button: 'Pilih produk',
  rows: products.slice(0, 10).map((p, i) => ({ id: tapId.product(quoteId, i), title: cut(p.name, 24), description: cut(`${idr(p.unitPrice)} per item${p.name.length > 24 ? ` · ${p.name}` : ''}`, 72) })),
});

export const qtyButtons = (quoteId: string, product: string): InteractiveSpec => ({
  type: 'buttons',
  text: cut(`${product}. ${ORDER_COPY.askQty}`, 1024),
  buttons: [1, 2, 3].map((n) => ({ id: tapId.qty(quoteId, n), title: String(n) })),
});

/** "hari ini", "besok", or the WIB weekday and date of a slot start. */
function dayOf(at: Date, now: Date): string {
  const day = wibDate(at);
  if (day === wibDate(now)) return 'hari ini';
  if (day === wibDate(now.getTime() + 86_400_000)) return 'besok';
  return new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', weekday: 'long', day: 'numeric', month: 'short' }).format(at);
}
const clock = (at: Date): string => new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit', hour12: false }).format(at).replace(':', '.');

export const deliveryLine = (q: Quote, now: Date): string =>
  q.delivery.kind === 'ASAP'
    ? 'Waktu antar: secepatnya, selama depot buka.'
    : `Waktu antar: depot sedang tutup atau segera tutup, diantar ${dayOf(new Date(q.delivery.at), now)} ${q.delivery.window ?? `mulai ${clock(new Date(q.delivery.at))}`}.`;

const MAX_ITEM_LINES = 4;
const STOP_LINE = 'Kabar pesanan tidak dikirim karena kamu pernah balas STOP. Balas MULAI untuk menerima kabar.';

/** The summary text: depot, lines, fee, discount, total, address, time, other running orders, the consent sentence and its links. */
export function summaryText(q: Quote, web: string, now: Date, changed = false): string {
  const shown = q.items.slice(0, MAX_ITEM_LINES).map((i) => `- ${cut(i.name, 40)} x${i.quantity}: ${idr(i.lineTotal)}`);
  const more = q.items.length - MAX_ITEM_LINES;
  const latest = q.openOrders.latest;
  return [
    ...(changed ? [ORDER_COPY.changed] : []),
    `Ringkasan pesanan, ${cut(q.depot, 60)}:`,
    ...shown,
    ...(more > 0 ? [`+${more} produk lain`] : []),
    `Ongkir: ${idr(q.deliveryFee)}`,
    ...(q.discount > 0 ? [`Diskon: -${idr(q.discount)}`] : []),
    `Total: ${idr(q.total)}`,
    `Alamat: ${cut(q.address.line, 120)}${q.address.landmark ? ` (patokan: ${cut(q.address.landmark, 60)})` : ''}`,
    deliveryLine(q, now),
    ...(q.openOrders.count > 0 && latest ? [`Pesanan lain yang masih berjalan: ${q.openOrders.count} (terbaru ${latest.orderNumber}, ${idr(latest.total)}).`] : []),
    '',
    q.consent.stopped ? STOP_LINE : q.consent.text,
    `Syarat: ${web}/syarat-ketentuan`,
    `Privasi: ${web}/kebijakan-privasi`,
    '',
    'Ketik BATAL kalau tidak jadi. Ringkasan berlaku 15 menit.',
  ].join('\n');
}

const PAY_TITLE: Record<Method, string> = { CASH: 'Bayar di tempat', QRIS: 'Bayar QRIS' };

/** The summary and its buttons: one message when it fits Meta's 1,024 letters, else the text first and a short button message. */
export function summaryOut(q: Quote, quoteId: string, rev: number, web: string, now: Date, changed = false): Out[] {
  const buttons = [...(['CASH', 'QRIS'] as const).filter((m) => q.methods.includes(m)).map((m) => ({ id: tapId.pay(quoteId, m, rev), title: PAY_TITLE[m] })), { id: tapId.edit(quoteId), title: 'Ubah pesanan' }];
  const body = summaryText(q, web, now, changed);
  return body.length <= 1024 ? [{ type: 'buttons', text: body, buttons }] : [body, { type: 'buttons', text: `Pilih cara bayar untuk total ${idr(q.total)}:`, buttons }];
}

/** The answer to a pay tap that placed the order. `expectedDelivery` is the summary's ('ASAP' or a slot start). */
export function placedText(p: Extract<WaResult, { kind: 'PLACED' }>, web: string, expectedDelivery: string): string {
  const link = p.trackingToken ? `${web}/track?token=${p.trackingToken}` : null;
  const lines =
    p.method === 'CASH'
      ? [`Pesanan ${p.orderNumber} tercatat, menunggu depot menerima. Bayar tunai ke kurir ${idr(p.total)}.`, link ? `Lacak: ${link}` : 'Lacak lewat menu 2 (Cek status).']
      : link
        ? [
            `Pesanan ${p.orderNumber} tercatat. Bayar QRIS ${idr(p.total)} ${RECEIPT_AT}${link}`,
            expectedDelivery === 'ASAP' ? 'Unggah bukti dalam 60 menit supaya pesanan tidak batal otomatis.' : 'Unggah bukti sebelum jam antar dimulai supaya pesanan tidak batal otomatis.',
          ]
        : [`Pesanan ${p.orderNumber} tercatat. Untuk bayar QRIS, ${cs}.`];
  return [...lines, ...(p.updates === 'RECORDED' ? ['Kabar pesanan dikirim ke WhatsApp ini.'] : []), ORDER_COPY.cancelHint].join('\n');
}

/** What the QRIS line of placedText says before its link; inbound.ts finds that line by it. */
export const RECEIPT_AT = 'lalu unggah bukti bayar di ';

/**
 * The answer to a photo sent in the chat: the bot cannot read it, and it is often the QRIS receipt, so it says where that
 * order takes it. `placed` is the bot's own placedText line. Null when that line has no order or link to point at.
 */
export function receiptHint(placed: string | null): string | null {
  const m = /^Pesanan (\S+) tercatat\. Bayar QRIS .* lalu unggah bukti bayar di (https?:\/\/\S+)/.exec(placed ?? '');
  return m ? `Kami baru bisa membaca pesan teks. Kalau itu bukti bayar pesanan ${m[1]}, unggah di ${m[2]}\nKalau tidak bisa diunggah, pilih 4 untuk CS. Untuk hal lain, ketik MENU.` : null;
}

// ---- BATAL ----------------------------------------------------------------------------------------

const CANCELLABLE = new Set(['CREATED', 'CONFIRMED', 'PREPARING']);
/** A WhatsApp order the bot may offer to cancel: not paid, before a courier. HD checks everything again. */
export const cancellable = (o: OrderView): boolean => o.waPaymentMethod !== null && CANCELLABLE.has(o.status) && o.paymentStatus !== 'PAID';
const paidWa = (o: OrderView): boolean => o.waPaymentMethod !== null && CANCELLABLE.has(o.status) && o.paymentStatus === 'PAID';
const itemCount = (o: OrderView): number => o.items.reduce((n, i) => n + i.quantity, 0);
const head = (line: string): string => `${ORDER_COPY.cancelHeader}\n${line}`;

/** The reply to BATAL from the status list (newest first, as HD sends it). `minute` stamps the buttons (15-minute life). */
export function cancelOffer(orders: readonly OrderView[], minute: number): Out {
  const open = orders.filter(cancellable);
  const paid = orders.find(paidWa);
  const paidLine = paid ? `Pesanan ${paid.orderNumber} sudah dibayar. Untuk membatalkan dan mengembalikan dana, ${cs}.` : null;
  if (open.length === 0) return head(paidLine ?? ORDER_COPY.cancelNone);
  if (open.length === 1) {
    const o = open[0]!;
    return { type: 'buttons', text: head([`Batalkan pesanan ${o.orderNumber} (${idr(Number(o.total))}, ${itemCount(o)} item)?`, ...(paidLine ? [paidLine] : [])].join('\n')), buttons: [{ id: tapId.yes(o.orderNumber, minute), title: 'Ya, batalkan' }, { id: tapId.no(o.orderNumber), title: 'Tidak' }] };
  }
  const rest = open.length - 10;
  return {
    type: 'list',
    text: head([ORDER_COPY.cancelPickText, ...(rest > 0 ? [`+${rest} lainnya, ${cs}.`] : []), ...(paidLine ? [paidLine] : [])].join('\n')),
    button: 'Pilih pesanan',
    rows: open.slice(0, 10).map((o) => ({ id: tapId.pick(o.orderNumber, minute), title: cut(o.orderNumber, 24), description: cut(`${idr(Number(o.total))} · ${itemCount(o)} item`, 72) })),
  };
}

export const cancelConfirm = (orderNumber: string, minute: number): InteractiveSpec => ({
  type: 'buttons',
  text: `Batalkan pesanan ${orderNumber}?`,
  buttons: [{ id: tapId.yes(orderNumber, minute), title: 'Ya, batalkan' }, { id: tapId.no(orderNumber), title: 'Tidak' }],
});

export function cancelText(r: CancelResult): string {
  if (r.kind === 'ERROR') return ORDER_COPY.cancelUnknown;
  const no = r.orderNumber;
  switch (r.kind) {
    case 'CANCELLED':
      return r.method === 'QRIS' ? `Pesanan ${no} dibatalkan. Kalau sudah terlanjur bayar, ${cs} supaya dana dikembalikan.` : `Pesanan ${no} dibatalkan.`;
    case 'ALREADY_CANCELLED':
      return `Pesanan ${no} sudah dibatalkan.`;
    case 'TOO_LATE':
      return `Kurir sudah ditugaskan, pesanan ${no} tidak bisa dibatalkan lewat bot. Ketik 4 untuk CS.`;
    case 'NEEDS_CS':
      return `Pesanan ${no} sudah dibayar atau bukti bayarnya sudah terkirim. Ketik 4 untuk CS supaya dibatalkan dan dana dikembalikan.`;
    case 'NOT_WA_ORDER':
      return `Pesanan ${no} dibuat lewat aplikasi. Batalkan dari aplikasi Hydromart.`;
    case 'NOT_FOUND':
      return ORDER_COPY.cancelNotFound;
    case 'ACCOUNT_BLOCKED':
      return ORDER_COPY.cancelBlocked;
  }
}
