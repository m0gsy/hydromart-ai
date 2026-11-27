import { beforeEach, describe, expect, it, vi } from 'vitest';

const who = vi.hoisted(() => ({ n: 0 }));
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT ${to}`);
  },
}));
vi.mock('@/lib/auth/session', () => ({
  requireSession: async () => ({ sub: `00000000-0000-4000-8000-${String(who.n).padStart(12, '0')}`, role: 'FINANCE', depotId: null, exp: 0, token: 'jwt' }),
}));
vi.mock('@/lib/db', () => ({ prisma: { tag: 'db' } }));
const access = vi.hoisted(() => vi.fn());
vi.mock('@/lib/agents/access', () => ({ teamAccess: (...a: unknown[]) => access(...a) }));
const log = vi.hoisted(() => vi.fn());
vi.mock('@/lib/agents/spend', () => ({ logWork: (...a: unknown[]) => log(...a) }));
const book = vi.hoisted(() => vi.fn());
vi.mock('@/lib/area/wilayah', async (orig) => ({ ...(await orig<typeof import('@/lib/area/wilayah')>()), loadBook: (...a: unknown[]) => book(...a) }));
const size = vi.hoisted(() => ({ bytes: 5 }));
vi.mock('@/lib/area/wilayah-xlsx', () => ({ buildWilayahWorkbook: async () => ({ xlsx: { writeBuffer: async () => new Uint8Array(size.bytes) } }) }));
vi.mock('@/lib/read/load', () => ({ readerFor: () => ({ reader: {} }), Run: class {} }));

import { GET } from './route';

const DATA = {
  sh: { depot: undefined as string | undefined, bulan: '2026-10', dataset: { id: '00000000-0000-4000-8000-0000000000d1' }, a: { version: 3 } },
  levels: { kecamatan: { rows: [1, 2] }, kelurahan: { rows: [1] }, sel: { rows: [1, 2, 3] } },
};
const get = (q = '') => GET(new Request(`https://ai.example.test/wilayah/unduh${q}`));

beforeEach(() => {
  vi.clearAllMocks();
  who.n += 1;
  size.bytes = 5;
  access.mockResolvedValue({ kind: 'ok', read: true, manage: false, stop: false, role: 'FINANCE' });
  book.mockResolvedValue(DATA);
  log.mockResolvedValue(undefined);
});

describe('GET /wilayah/unduh', () => {
  it('403 for a caller without read, 503 while access cannot be read, and nothing is loaded or logged', async () => {
    access.mockResolvedValue({ kind: 'none' });
    const r = await get();
    expect(r.status).toBe(403);
    expect(await r.text()).toBe('Peran Anda tidak boleh mengunduh data wilayah.');
    access.mockResolvedValue({ kind: 'unavailable' });
    expect((await get()).status).toBe(503);
    expect(book).not.toHaveBeenCalled();
    expect(log).not.toHaveBeenCalled();
  });

  it('429 with Retry-After on a second download within 10 seconds, but another person is not held', async () => {
    expect((await get()).status).toBe(200);
    const r = await get();
    expect(r.status).toBe(429);
    expect(Number(r.headers.get('retry-after'))).toBeGreaterThan(0);
    who.n += 1;
    expect((await get()).status).toBe(200);
  });

  it('success: one log line that fits the database check and names the dataset and the version, and the download headers', async () => {
    const r = await get('?depot=D01&bulan=2026-10');
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toBe('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    expect(r.headers.get('content-disposition')).toBe('attachment; filename="wilayah-jaringan-2026-10.xlsx"');
    expect(r.headers.get('cache-control')).toBe('no-store');
    expect((await r.arrayBuffer()).byteLength).toBe(5);
    expect(log).toHaveBeenCalledTimes(1);
    const entry = log.mock.calls[0]?.[1] as { agentId: string; kind: string; outcome: string; summary: string };
    expect(entry).toMatchObject({ agentId: 'wilayah-unduh', kind: 'UNDUH_WILAYAH', outcome: 'SELESAI' });
    expect(entry.summary).toMatch(/^[A-Za-z0-9:._ ,#=/-]{0,200}$/);
    expect(entry.summary).toContain('dataset=00000000-0000-4000-8000-0000000000d1');
    expect(entry.summary).toContain('asumsi=3');
    expect(entry.summary).toContain('baris=6');
    expect(entry.summary).toContain('peran=FINANCE');
  });

  it('a picked depot is in the file name and the log line', async () => {
    book.mockResolvedValue({ ...DATA, sh: { ...DATA.sh, depot: 'D01' } });
    const r = await get('?depot=D01');
    expect(r.headers.get('content-disposition')).toContain('wilayah-D01-2026-10.xlsx');
    expect((log.mock.calls[0]?.[1] as { summary: string }).summary).toContain('depot=D01 ');
  });

  it('a failing audit gives 503 and no body', async () => {
    log.mockRejectedValue(new Error('db down'));
    const r = await get();
    expect(r.status).toBe(503);
    expect(await r.text()).toContain('Tidak ada berkas yang dibuat.');
    expect(r.headers.get('content-type')).toContain('text/plain');
  });

  it('413 over the size cap (and no log line), 404 without a dataset', async () => {
    size.bytes = 10 * 1024 * 1024 + 1;
    expect((await get()).status).toBe(413);
    expect(log).not.toHaveBeenCalled();
    who.n += 1;
    book.mockResolvedValue(null);
    const r = await get();
    expect(r.status).toBe(404);
    expect(await r.text()).toBe('Belum ada data pasar.');
  });
});
