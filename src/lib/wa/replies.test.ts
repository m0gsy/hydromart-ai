import { describe, expect, it } from 'vitest';
import { depotReply, type DepotView } from './depots';
import { formatOrders, type OrderView, STATUS_WORDS } from './orders';

const order = (n: number, over: Partial<OrderView> = {}): OrderView => ({
  orderNumber: `HM-${n}`,
  items: [{ name: 'Galon 19L', quantity: 2 }],
  total: 38000,
  paymentStatus: 'PAID',
  status: 'PREPARING',
  depot: 'Depot Pekayon',
  deliveryWindow: '09.00-12.00',
  scheduledFor: '26 Nov',
  waPaymentMethod: null,
  ...over,
});

describe('formatOrders', () => {
  it('prints the empty line, and one order the way the copy shows it', () => {
    expect(formatOrders([])).toContain('Kami tidak menemukan pesanan di nomor ini.');
    expect(formatOrders([order(1)])).toBe(
      'Pesanan di nomor ini:\nHM-1 · Galon 19L x2 · Rp38.000 · Lunas · Disiapkan · Depot Pekayon · Kirim 26 Nov 09.00-12.00\nKetik MENU untuk kembali.',
    );
  });
  it('shows at most 3 lines, running orders first, then how many more', () => {
    const text = formatOrders([order(1, { status: 'COMPLETED' }), order(2, { status: 'COMPLETED' }), order(3), order(4, { status: 'ON_DELIVERY' }), order(5, { status: 'CANCELLED' })]);
    const lines = text.split('\n');
    expect(lines.slice(1, 4).map((l) => l.split(' · ')[0])).toEqual(['HM-3', 'HM-4', 'HM-1']);
    expect(lines[4]).toBe('dan 2 pesanan lain, buka aplikasi Hydromart untuk daftar lengkap');
    expect(formatOrders([order(1), order(2), order(3)])).not.toContain('pesanan lain');
  });
  it('copes with a null payment, no depot, no window and an unknown status', () => {
    const line = formatOrders([order(1, { paymentStatus: null, depot: null, deliveryWindow: null, scheduledFor: null, status: 'SOMETHING_NEW' })]).split('\n')[1];
    expect(line).toBe('HM-1 · Galon 19L x2 · Rp38.000 · Diproses');
  });
  it('never renders a field outside the contract, whatever the object carries', () => {
    const rich = { ...order(1), address: 'Jl. Rahasia 12', customerName: 'Budi Santoso', courier: 'Andi', phone: '6281200000001' };
    const text = formatOrders([rich]);
    for (const secret of ['Rahasia', 'Budi', 'Andi', '6281200000001']) expect(text).not.toContain(secret);
  });
  it('knows every status of the order service', () => {
    // HD's OrderStatus enum (hydromart-digital, order-service). A new value there must be added here: this list is the reminder.
    expect(Object.keys(STATUS_WORDS).sort()).toEqual(['CANCELLED', 'COMPLETED', 'CONFIRMED', 'CREATED', 'DELIVERED', 'DRIVER_ASSIGNED', 'ON_DELIVERY', 'PICKED_UP', 'PREPARING', 'VOIDED']);
  });
});

const depot = (name: string, city: string, over: Partial<DepotView> = {}): DepotView => ({
  name, address: `Jl. ${name} 1, ${city}`, city, held: false, hours: '08.00-17.00', holiday: null, ...over,
});
describe('depotReply', () => {
  const all = [depot('Depot Pekayon', 'Bekasi'), depot('Depot Kranji', 'Bekasi'), depot('Depot Cibubur', 'Jakarta Timur'), depot('Depot Tahan', 'Bandung', { held: true })];
  it('matches city or address, ignoring case and accents, up to 3', () => {
    expect(depotReply(all, 'bEkÁsi')).toContain('Depot Pekayon');
    expect(depotReply(all, 'cibubur')).toContain('Buka hari ini: 08.00-17.00');
    expect(depotReply([...all, depot('A', 'Bekasi'), depot('B', 'Bekasi')], 'bekasi').split('\n\n')).toHaveLength(3);
  });
  it('leaves out a depot on quality hold', () => {
    expect(depotReply(all, 'bandung')).not.toContain('Tahan');
    expect(depotReply(all, 'bandung')).toBe('Belum ada depot dengan nama itu. Kota yang kami layani: Bekasi, Jakarta Timur.');
  });
  it('says the hours cannot be read, and prints a holiday', () => {
    expect(depotReply([depot('X', 'Depok', { hours: null })], 'depok')).toContain('Jam buka: lihat di aplikasi Hydromart');
    expect(depotReply([depot('X', 'Depok', { holiday: 'Hari ini' })], 'depok')).toContain('Libur: Hari ini');
  });
  it('lists at most 10 cities, alphabetically, for no match or an empty query', () => {
    const many = Array.from({ length: 12 }, (_, i) => depot(`D${i}`, `Kota ${String.fromCharCode(76 - i)}`));
    const reply = depotReply(many, '');
    expect(reply.match(/Kota [A-Z]/g)).toHaveLength(10);
    expect(reply.indexOf('Kota A')).toBeLessThan(reply.indexOf('Kota J'));
    expect(reply).not.toContain('Kota K');
  });
});
