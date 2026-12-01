import { beforeEach, describe, expect, it, vi } from 'vitest';

const session = { sub: 'u1', role: 'DIREKTUR', depotId: null, exp: 1, token: 't' };
let signedIn = true;
let hdQueues: { key: string; href: string; count: number | null; oldestAt: null }[] | 'fail' = [{ key: 'refunds', href: '/x', count: 2, oldestAt: null }];
const get = vi.fn(async () => (hdQueues === 'fail' ? { kind: 'trouble' } : { kind: 'ok', data: { queues: hdQueues } }));

vi.mock('@/lib/auth/session', () => ({
  requireSession: async () => {
    if (!signedIn) throw new Error('NEXT_REDIRECT');
    return session;
  },
}));
vi.mock('@/lib/auth/config', () => ({ authConfig: () => ({ apiUrl: 'https://api.example.test' }) }));
vi.mock('@/lib/crm/access', () => ({ crmAccess: async () => ({ kind: 'full', settings: true, legalEntities: [] }) }));
vi.mock('@/lib/agents/access', () => ({ teamAccess: async () => ({ kind: 'ok', read: true, manage: false, stop: false, role: 'DIREKTUR' }) }));
vi.mock('@/lib/approvals/inbox', () => ({ loadInbox: async () => [1, 2, 3] }));
vi.mock('@/lib/db', () => ({ prisma: {} }));
vi.mock('@/lib/read/client', () => ({ createReader: () => ({ get }) }));

// A fresh module per test: the route keeps its 30 s cache in the process.
async function call() {
  vi.resetModules();
  return (await import('./route')).GET;
}

beforeEach(() => {
  signedIn = true;
  hdQueues = [{ key: 'refunds', href: '/x', count: 2, oldestAt: null }];
  get.mockClear();
});

describe('GET /api/nav-state', () => {
  it('answers 401 without a session, never cached', async () => {
    signedIn = false;
    const res = await (await call())();
    expect(res.status).toBe(401);
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('answers role, crm and the Inbox number (AI items plus HD queues)', async () => {
    const res = await (await call())();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ role: 'DIREKTUR', crm: 'full', inbox: 5 });
  });

  it('does not ask hydromart again within 30 seconds', async () => {
    const GET = await call();
    await GET();
    await GET();
    expect(get).toHaveBeenCalledTimes(1);
  });

  it('gives a null number, not 0, when the HD read failed, and does not cache the failure', async () => {
    hdQueues = 'fail';
    const GET = await call();
    expect((await (await GET()).json()).inbox).toBeNull();
    hdQueues = [{ key: 'refunds', href: '/x', count: 1, oldestAt: null }];
    expect((await (await GET()).json()).inbox).toBe(4);
    expect(get).toHaveBeenCalledTimes(2);
  });
});
