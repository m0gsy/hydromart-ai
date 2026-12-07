import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';

import type { PrismaClient } from '@/generated/prisma/client';
import type { TeamAccess } from '@/lib/agents/rules';

import { setCurrent, uploadMarket } from './upload';
import { goodPair, setCell } from './test-fixture';

const WHO = { sub: '00000000-0000-4000-8000-000000000001', role: 'DIREKTUR' };
const manage: TeamAccess = { read: true, manage: true, stop: true, role: 'DIREKTUR' };
const viewer: TeamAccess = { read: true, manage: false, stop: false, role: 'MARKETING' };
const pair = goodPair();
const blob = (s: string) => new Blob([s]);
const files = (csv = pair.csv, meta: unknown = pair.meta, laporan: unknown = null) => ({
  csv: blob(csv),
  meta: blob(JSON.stringify(meta)),
  laporan: laporan === null ? null : blob(JSON.stringify(laporan)),
});

function fakeDb(over: { existing?: boolean; failCreate?: unknown } = {}) {
  const calls: string[] = [];
  const created: Record<string, unknown>[] = [];
  const chunks: number[] = [];
  const inserts: unknown[][] = [];
  const tx = {
    // The lock and the row inserts are both raw: the SQL tells them apart.
    $executeRaw: vi.fn(async (sql: TemplateStringsArray, ...values: unknown[]) => {
      if (!sql.join('?').includes('INSERT INTO "market_rows"')) {
        calls.push('lock');
        return 1;
      }
      calls.push('rows');
      inserts.push(values);
      chunks.push((values[1] as unknown[]).length);
      return (values[1] as unknown[]).length;
    }),
    marketDataset: {
      create: vi.fn(async (a: { data: Record<string, unknown> }) => {
        if (over.failCreate) throw over.failCreate;
        calls.push('dataset');
        created.push(a.data);
        return { id: '00000000-0000-4000-8000-0000000000d1' };
      }),
      findUnique: vi.fn(async () => ({ id: '00000000-0000-4000-8000-0000000000d2', period: '2026-10' })),
    },
    marketCurrent: {
      upsert: vi.fn(async () => {
        calls.push('current');
        return {};
      }),
    },
  };
  const db = {
    marketDataset: { findUnique: vi.fn(async () => (over.existing ? { id: 'x' } : null)) },
    $transaction: vi.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)),
  } as unknown as PrismaClient;
  return { db, tx, calls, created, chunks, inserts };
}

describe('uploading the market pair', () => {
  it('refuses a role that may not manage, and a missing file, and a file over its limit', async () => {
    const { db } = fakeDb();
    expect(await uploadMarket(db, WHO, viewer, files())).toMatchObject({ ok: false, error: 'NOT_ALLOWED' });
    expect(await uploadMarket(db, WHO, manage, { csv: null, meta: blob('{}'), laporan: null })).toMatchObject({ error: 'NO_FILE' });
    expect(await uploadMarket(db, WHO, manage, { csv: blob(''), meta: blob('{}'), laporan: null })).toMatchObject({ error: 'NO_FILE' });
    expect(await uploadMarket(db, WHO, manage, { ...files(), meta: blob('x'.repeat(256 * 1024 + 1)) })).toMatchObject({ error: 'TOO_BIG' });
    expect(await uploadMarket(db, WHO, manage, { ...files(), laporan: blob('x'.repeat(1024 * 1024 + 1)) })).toMatchObject({ error: 'TOO_BIG' });
    expect(await uploadMarket(db, WHO, manage, { ...files(), csv: new Blob([new Uint8Array(15 * 1024 * 1024 + 1)]) })).toMatchObject({ error: 'TOO_BIG' });
  });

  it('writes nothing when the guard refuses a file', async () => {
    const { db, calls } = fakeDb();
    const r = await uploadMarket(db, WHO, manage, files(setCell(pair.csv, 0, 'servedByDepot', '0811 1111 111')));
    expect(r).toMatchObject({ ok: false, error: 'PII_VALUE', detail: { n: 2, kolom: 'servedByDepot', berkas: 'csv' } });
    expect(JSON.stringify(r)).not.toContain('0811');
    expect(calls).toEqual([]);
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it('refuses the same CSV twice', async () => {
    const { db } = fakeDb({ existing: true });
    expect(await uploadMarket(db, WHO, manage, files())).toEqual({ ok: false, error: 'DUPLICATE', detail: undefined });
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it('answers DUPLICATE when two people send the same file at once (unique hash)', async () => {
    const { db } = fakeDb({ failCreate: Object.assign(new Error('unique'), { code: 'P2002' }) });
    expect(await uploadMarket(db, WHO, manage, files())).toMatchObject({ error: 'DUPLICATE' });
  });

  it('takes the lock, then writes the dataset, the rows and the pointer, in that order, in one transaction', async () => {
    const { db, calls, created, chunks, inserts } = fakeDb();
    const r = await uploadMarket(db, WHO, manage, files(pair.csv, pair.meta, pair.report));
    expect(r).toEqual({ ok: true, done: 'UPLOADED', detail: { periode: '2026-11' } });
    expect(calls).toEqual(['lock', 'dataset', 'rows', 'current']);
    expect(chunks).toEqual([67]);
    // The dataset id, then one array per column in the INSERT's order (level ... by_source).
    const [datasetId, ...columns] = inserts[0] as unknown[];
    expect(datasetId).toBe('00000000-0000-4000-8000-0000000000d1');
    expect(columns).toHaveLength(11);
    expect(columns.every((c) => Array.isArray(c) && c.length === 67)).toBe(true);
    expect(typeof (columns[10] as unknown[])[0]).toBe('string'); // by_source as JSON text, cast to jsonb in SQL
    expect(db.$transaction).toHaveBeenCalledTimes(1);
    expect(created[0]).toMatchObject({
      period: '2026-11',
      runDate: '2026-11-27',
      release: '2026-11-18.0',
      csvSha256: createHash('sha256').update(Buffer.from(pair.csv)).digest('hex'),
      rowCount: 67,
      uploadedBy: WHO.sub,
      uploadedByRole: 'DIREKTUR',
      thirdPartyCostIdr: 0,
    });
    expect((created[0]?.runReport as Record<string, unknown>) ?? {}).not.toHaveProperty('candidateFiles');
  });

  it('writes rows in chunks of 5,000', async () => {
    const { db, chunks } = fakeDb();
    const N = 1300; // N kecamatan and N cells of one business each: 4N = 5,200 rows
    const head = pair.csv.split('\r\n')[0] as string;
    const tail = '2026-11-18.0,2026-11-27T10:00:00.000Z';
    const line = (level: string, code: string, category: string) => `${level},${code},,,${category},1,1,1.0000,5,5,"{""osm"":1}",${tail}`;
    const body = Array.from({ length: N }, (_, i) => {
      const kec = String(1_000_000 + i);
      return [line('kecamatan', kec, 'all'), line('kecamatan', kec, 'kos'), line('cell1km', `${i}:${i}`, 'all'), line('cell1km', `${i}:${i}`, 'kos')].join('\r\n');
    });
    const meta = { ...pair.meta, rowCounts: { businesses: N, kecamatan: N, kelurahan: 0, cell1km: N, csvRows: 4 * N } };
    const r = await uploadMarket(db, WHO, manage, files(`${head}\r\n${body.join('\r\n')}\r\n`, meta));
    expect(r).toMatchObject({ ok: true, done: 'UPLOADED' });
    expect(chunks).toEqual([5000, 200]);
  });
});

describe('making an earlier upload current', () => {
  it('refuses a role that may not manage, and an id that is not a uuid', async () => {
    const { db } = fakeDb();
    expect(await setCurrent(db, WHO, viewer, '00000000-0000-4000-8000-0000000000d2')).toMatchObject({ error: 'NOT_ALLOWED' });
    expect(await setCurrent(db, WHO, manage, 'x; DROP')).toMatchObject({ error: 'NO_DATASET' });
  });

  it('points the one row at the dataset and says which period it was', async () => {
    const { db, calls } = fakeDb();
    expect(await setCurrent(db, WHO, manage, '00000000-0000-4000-8000-0000000000d2')).toEqual({ ok: true, done: 'CURRENT_SET', detail: { periode: '2026-10' } });
    expect(calls).toEqual(['lock', 'current']);
  });
});
