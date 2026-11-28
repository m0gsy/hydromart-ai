import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({ redirect: (to: string) => { throw new Error(`REDIRECT ${to}`); } }));
vi.mock('@/lib/auth/session', () => ({ requireSession: vi.fn(async () => ({ sub: 'u', token: 'jwt' })) }));
const access = vi.hoisted(() => vi.fn());
vi.mock('@/lib/agents/access', () => ({ teamAccess: (...a: unknown[]) => access(...a) }));
const exportRows = vi.hoisted(() => vi.fn());
vi.mock('@/lib/claims/export', async (orig) => ({ ...(await orig<typeof import('@/lib/claims/export')>()), exportRows }));
vi.mock('@/lib/db', () => ({ prisma: {} }));

import { GET } from './route';

const get = (qs = '') => GET(new Request(`http://x/klaim/ekspor${qs}`));
beforeEach(() => {
  vi.clearAllMocks();
  access.mockResolvedValue({ kind: 'ok', read: true, manage: false, stop: false, role: 'MARKETING' });
  exportRows.mockResolvedValue({ rows: [], truncated: false });
});

describe('GET /klaim/ekspor', () => {
  it('refuses a person without team access and reads nothing', async () => {
    access.mockResolvedValue({ kind: 'none' });
    expect((await get()).status).toBe(403);
    expect(exportRows).not.toHaveBeenCalled();
  });

  it('whitelists the status and passes hukum=belum as open', async () => {
    await get('?status=APPROVED&hukum=belum');
    expect(exportRows.mock.calls[0]![1]).toMatchObject({ status: 'APPROVED', open: true });
    await get('?status=HACK');
    expect(exportRows.mock.calls[1]![1]).toMatchObject({ status: undefined, open: false });
  });

  it('sends a CSV with a BOM and no cache, and X-Truncated only when rows were cut', async () => {
    const res = await get();
    expect(res.headers.get('content-type')).toBe('text/csv; charset=utf-8');
    expect(res.headers.get('content-disposition')).toMatch(/^attachment; filename="klaim-\d{4}-\d{2}-\d{2}\.csv"$/);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('x-truncated')).toBeNull();
    expect([...new Uint8Array(await res.arrayBuffer()).slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    exportRows.mockResolvedValue({ rows: [], truncated: true });
    expect((await get()).headers.get('x-truncated')).toBe('true');
  });
});
