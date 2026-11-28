import { describe, expect, it, vi } from 'vitest';
import { lookupOrders } from './orders-client';
import { formatOrders } from './orders';

const n8n = { origin: 'http://n8n:5678', token: 't'.repeat(40) };
const answer = (status: number, body: unknown) => vi.fn(async () => new Response(JSON.stringify(body), { status }));
const order = { orderNumber: 'HM-1', createdAt: '2026-11-25 09:41', items: [{ name: 'Galon 19L', quantity: 2 }], total: 38000, paymentStatus: 'PENDING', paymentMethod: 'QRIS', status: 'PREPARING', depot: 'Depot Pekayon', deliveryWindow: '09:00-12:00', scheduledFor: '2026-11-26 09:00' };

describe('lookupOrders', () => {
  it('posts the sender number in the BODY (never the URL) to the workflow with the shared token', async () => {
    const f = answer(200, { orders: [order] });
    const out = await lookupOrders(n8n, '6281234567890', f);
    expect(out.kind).toBe('ok');
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('http://n8n:5678/webhook/hd-wa-order-status');
    expect(url).not.toContain('6281234567890');
    expect(JSON.parse(init.body as string)).toEqual({ msisdn: '6281234567890' });
    expect((init.headers as Record<string, string>).authorization).toBe(`Bearer ${n8n.token}`);
  });
  it('keeps an empty list as an empty list (the one case that may say "no orders")', async () => {
    expect(await lookupOrders(n8n, '62812', answer(200, { orders: [] }))).toEqual({ kind: 'ok', orders: [] });
  });
  it.each([
    ['n8n off', null, answer(200, { orders: [] })],
    ['a workflow failure (HD 503 behind it)', n8n, answer(500, {})],
    ['no list', n8n, answer(200, { nope: 1 })],
    ['rows that cannot be read', n8n, answer(200, { orders: [{ x: 1 }] })],
  ])('is an error, never "no orders", for %s', async (_n, cfg, f) => {
    expect(await lookupOrders(cfg, '62812', f)).toEqual({ kind: 'error' });
  });
  it('is an error for a timeout or a network failure', async () => {
    expect(await lookupOrders(n8n, '62812', vi.fn(async () => Promise.reject(new Error('boom'))))).toEqual({ kind: 'error' });
  });
  it('drops every field it does not read, so an address or a name can never reach the reply', async () => {
    const dirty = { ...order, address: 'Jl. Mawar 5 RT 3', customerName: 'Budi Santoso', courier: 'Andi', phone: '081234567890', items: [{ name: 'Galon 19L', quantity: 2, note: 'pagar hijau' }] };
    const out = await lookupOrders(n8n, '62812', answer(200, { orders: [dirty] }));
    expect(JSON.stringify(out)).not.toMatch(/Mawar|Budi|Andi|081234567890|pagar|address|customerName|courier/);
    expect(out.kind === 'ok' && formatOrders(out.orders)).toContain('HM-1');
  });
});
