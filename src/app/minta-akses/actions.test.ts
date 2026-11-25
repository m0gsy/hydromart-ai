import { beforeEach, describe, expect, it, vi } from 'vitest';

const record = vi.fn();
const forward = vi.fn(async () => ({ forwarded: 1, failed: 0 }));
const later: (() => Promise<void>)[] = [];
let n8n: { origin: string; token: string } | null = { origin: 'http://n8n:5678', token: 't'.repeat(40) };

vi.mock('next/server', () => ({ after: (fn: () => Promise<void>) => void later.push(fn) }));
vi.mock('@/lib/auth/session', () => ({
  requireSession: async () => ({ sub: '11111111-1111-4111-8111-111111111111', role: 'FINANCE', depotId: null, exp: 0, token: 'jwt' }),
}));
vi.mock('@/lib/db', () => ({ prisma: { tag: 'db' } }));
vi.mock('@/lib/events/config', () => ({ n8nConfig: () => n8n }));
vi.mock('@/lib/events/forward', () => ({ forwardDue: (...args: unknown[]) => forward(...(args as [])) }));
vi.mock('@/lib/access-request/request', async (original) => ({
  ...(await original<typeof import('@/lib/access-request/request')>()),
  recordAccessRequest: (...args: unknown[]) => record(...args),
}));

import { submitRequest } from './actions';

const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};
const idle = { kind: 'idle', message: null } as const;

beforeEach(() => {
  record.mockReset();
  forward.mockClear();
  later.length = 0;
  n8n = { origin: 'http://n8n:5678', token: 't'.repeat(40) };
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('submitRequest', () => {
  it('records the request for the session person and says it was sent, then hands the event over', async () => {
    record.mockResolvedValue({ status: 'sent', eventId: 'ai-access-request:abc' });
    const state = await submitRequest(idle, form({ untuk: 'money', alasan: ' perlu untuk rapat ' }));
    expect(state).toEqual({ kind: 'sent', message: 'Permintaan terkirim. Pemberi akses akan menerima notifikasi.' });
    expect(record).toHaveBeenCalledWith({ tag: 'db' }, expect.objectContaining({ sub: '11111111-1111-4111-8111-111111111111', role: 'FINANCE' }), { group: 'money', legalEntityIds: [] }, 'perlu untuk rapat');
    await later[0]!();
    expect(forward).toHaveBeenCalledWith({ db: { tag: 'db' }, n8n }, { eventId: 'ai-access-request:abc' });
  });

  it('does not need n8n to be configured to record: the sweep hands it over later', async () => {
    record.mockResolvedValue({ status: 'sent', eventId: 'ai-access-request:abc' });
    n8n = null;
    expect((await submitRequest(idle, form({ untuk: 'hr' }))).kind).toBe('sent');
    await later[0]!();
    expect(forward).not.toHaveBeenCalled();
  });

  it('says "sudah diminta hari ini" and the hourly limit, and hands nothing over', async () => {
    record.mockResolvedValueOnce({ status: 'again' }).mockResolvedValueOnce({ status: 'limit' });
    expect(await submitRequest(idle, form({ untuk: 'money' }))).toMatchObject({ kind: 'again', message: expect.stringContaining('Sudah diminta hari ini') });
    expect(await submitRequest(idle, form({ untuk: 'money' }))).toMatchObject({ kind: 'limit', message: expect.stringContaining('3 permintaan') });
    expect(later).toEqual([]);
  });

  it('refuses a target it does not know, and a reason over 300 characters, without recording', async () => {
    expect(await submitRequest(idle, form({ untuk: 'omzet' }))).toMatchObject({ kind: 'error', message: expect.stringContaining('tidak dikenali') });
    expect(await submitRequest(idle, form({}))).toMatchObject({ kind: 'error' });
    expect(await submitRequest(idle, form({ untuk: 'money', alasan: 'x'.repeat(301) }))).toMatchObject({ kind: 'error', message: 'Alasan paling banyak 300 karakter.' });
    expect(record).not.toHaveBeenCalled();
  });

  it('tells the person when the database could not take it, and logs why', async () => {
    record.mockRejectedValue(new Error('db down'));
    expect(await submitRequest(idle, form({ untuk: 'money' }))).toMatchObject({ kind: 'error', message: expect.stringContaining('belum tercatat') });
    expect(later).toEqual([]);
  });
});
