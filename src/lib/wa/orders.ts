import { rupiah } from '@/lib/read/format';
import { COPY } from './copy';
import { cancellable, ORDER_COPY } from './order-wa';

/** One order of HD-18 (`POST /order/api/v1/machine/orders/by-phone`). Only these fields are ever read: no address, name or courier. */
export type OrderView = {
  orderNumber: string;
  items: { name: string; quantity: number }[];
  total: number | string;
  paymentStatus: string | null;
  status: string;
  depot: string | null;
  deliveryWindow: string | null;
  scheduledFor: string | null;
  /** AI-1 (HD-3): CASH or QRIS for an order made over WhatsApp, null for any other; BATAL offers only these. */
  waPaymentMethod: 'CASH' | 'QRIS' | null;
};

/**
 * HD's order statuses in words (HD's MachineOrder enum, contracts/ai-v1/orders.openapi.json). replies.test.ts pins these
 * keys (a reminder to compare with HD's enum by hand); an unknown status prints "Diproses".
 */
export const STATUS_WORDS: Record<string, string> = {
  CREATED: 'Menunggu depot',
  CONFIRMED: 'Diterima depot',
  PREPARING: 'Disiapkan',
  DRIVER_ASSIGNED: 'Kurir ditugaskan',
  PICKED_UP: 'Dibawa kurir',
  ON_DELIVERY: 'Dalam pengiriman',
  DELIVERED: 'Sudah sampai',
  COMPLETED: 'Selesai',
  CANCELLED: 'Dibatalkan',
  VOIDED: 'Dibatalkan',
};
const DONE = new Set(['DELIVERED', 'COMPLETED', 'CANCELLED', 'VOIDED']);
const PAYMENT_WORDS: Record<string, string> = { PAID: 'Lunas', UNPAID: 'Belum dibayar', PENDING: 'Belum dibayar' };
const MAX_LINES = 3;

function line(o: OrderView): string {
  const when = [o.scheduledFor, o.deliveryWindow].filter(Boolean).join(' ');
  return [
    o.orderNumber,
    o.items.map((i) => `${i.name} x${i.quantity}`).join(', '),
    rupiah(Number(o.total)),
    o.paymentStatus ? PAYMENT_WORDS[o.paymentStatus] : null,
    STATUS_WORDS[o.status] ?? 'Diproses',
    o.depot,
    when ? `Kirim ${when}` : null,
  ]
    .filter(Boolean)
    .join(' · ');
}

/**
 * The reply to menu 2: running orders first (HD sends newest first), at most 3 lines, then a pointer to the app.
 * `cancelHint` (AI-1, ordering on): one line pointing to BATAL when a WhatsApp order may still be cancelled by the bot.
 */
export function formatOrders(orders: readonly OrderView[], cancelHint = false): string {
  if (orders.length === 0) return COPY.orderEmpty;
  const sorted = [...orders.filter((o) => !DONE.has(o.status)), ...orders.filter((o) => DONE.has(o.status))];
  const rest = sorted.length - MAX_LINES;
  return [
    COPY.orderHeader,
    ...sorted.slice(0, MAX_LINES).map(line),
    ...(rest > 0 ? [`dan ${rest} pesanan lain, buka aplikasi Hydromart untuk daftar lengkap`] : []),
    ...(cancelHint && orders.some(cancellable) ? [ORDER_COPY.cancelHint] : []),
    COPY.orderTail,
  ].join('\n');
}
