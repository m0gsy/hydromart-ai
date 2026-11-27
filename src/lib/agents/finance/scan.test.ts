import { describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@/generated/prisma/client';
import { depotRows, scanFinance, u02Bucket8, u04Shortfall, u05Shortfall } from './scan';

const NOW = new Date('2026-11-27T00:00:00Z'); // 27 Nov, 07.00 WIB
const D1 = '00000000-0000-4000-8000-0000000000d1';
const D2 = '00000000-0000-4000-8000-0000000000d2';

/** A database that holds only what the scan touches. */
function fakeDb(existing: { rule: string }[] = []) {
  const created: Record<string, unknown>[] = [];
  const events: Record<string, unknown>[] = [];
  const db = {
    financeSettings: { findUnique: vi.fn(async () => null) },
    financeFlag: {
      createMany: vi.fn(async ({ data }: { data: Record<string, unknown>[] }) => {
        if (existing.some((e) => e.rule === data[0]!.rule)) return { count: 0 };
        created.push(...data);
        return { count: data.length };
      }),
    },
    agentSpendCap: { findMany: vi.fn(async () => []) },
    agentWorkLog: { create: vi.fn(async () => ({})) },
    agent: { findUnique: vi.fn(async () => ({ id: 'keuangan', name: 'Keuangan', bossRole: 'FINANCE' })) },
    hdEvent: { createMany: vi.fn(async ({ data }: { data: Record<string, unknown>[] }) => (events.push(...data), { count: data.length })) },
    $queryRaw: vi.fn(async () => []),
  };
  return { db: db as unknown as PrismaClient, created, events };
}

const split = (rows: { depotId: string; value: unknown }[]) => ({
  kind: 'ok' as const,
  data: { metricId: 'M', period: { unit: 'day', from: 'a', to: 'a' }, scope: { depotIds: [D1, D2], legalEntityIds: [] }, value: { total: 0, byDepot: rows }, status: 'ok' as const, unit: 'Rp', asOf: '2026-11-27T00:00:00Z' },
});

/** U-04 is short at D1 on the given days; D2 is never short; U-02 holds `aged` for D1. */
const reader = (shortOn: string[], aged: unknown = { byAge: {} }) => ({
  answer: vi.fn(async (_path: string, p: Record<string, string>) => {
    expect(p.split).toBe('depot');
    if (p.metric === 'U-04') return split([{ depotId: D1, value: { shortfallIdr: shortOn.includes(p.date!) ? 20_000 : 0 } }, { depotId: D2, value: { shortfallIdr: 0 } }]);
    if (p.metric === 'U-05') return split([{ depotId: D1, value: { shiftVariance: { shifts: 1, shortfallIdr: 0, surplusIdr: 0 } } }]);
    return split([{ depotId: D1, value: aged }]);
  }),
});

describe('scanFinance', () => {
  it('raises a repeated-shortfall flag for the depot that is short, with no amount in it, and one notice', async () => {
    const { db, created, events } = fakeDb();
    const r = await scanFinance(db, reader(['2026-11-20', '2026-11-22', '2026-11-25']) as never, NOW);
    expect(r).toEqual({ created: 1, unreadable: { u04: 0, u05: 0, u02: 0 } });
    expect(created).toEqual([{ rule: 'REPEATED_SHORTFALL', depotId: D1, agentId: null, period: '2026-W48', severity: 'MEDIUM', detail: {} }]);
    expect(events).toMatchObject([{ eventId: 'ai-agent-notice:flag:keuangan:2026-11-27', data: { kind: 'FLAG', agentId: 'keuangan', bossRole: 'FINANCE' } }]);
  });

  it('raises nothing, and no notice, when the days are quiet', async () => {
    const { db, created, events } = fakeDb();
    expect(await scanFinance(db, reader([]) as never, NOW)).toMatchObject({ created: 0 });
    expect([created, events]).toEqual([[], []]);
  });

  it('does not raise a flag it raised before, whatever its status', async () => {
    const { db, created } = fakeDb([{ rule: 'REPEATED_SHORTFALL' }]);
    expect((await scanFinance(db, reader(['2026-11-20', '2026-11-22', '2026-11-25']) as never, NOW)).created).toBe(0);
    expect(created).toEqual([]);
  });

  it('flags a large single shortfall of one depot, and only that depot', async () => {
    const { db, created } = fakeDb();
    const big = {
      answer: vi.fn(async (_p: string, p: Record<string, string>) =>
        split([{ depotId: D2, value: p.metric === 'U-04' ? { shortfallIdr: p.date === '2026-11-26' ? 80_000 : 0 } : p.metric === 'U-05' ? { shiftVariance: { shortfallIdr: 0 } } : { byAge: {} } }]),
      ),
    };
    await scanFinance(db, big as never, NOW);
    expect(created).toEqual([{ rule: 'LARGE_SHORTFALL', depotId: D2, agentId: null, period: '2026-11-26', severity: 'HIGH', detail: {} }]);
  });

  it('flags payments waiting 8 days or more above the limit, per depot', async () => {
    const { db, created } = fakeDb();
    await scanFinance(db, reader([], { byAge: { '8+': { totalIdr: 2_500_000, count: 6 } } }) as never, NOW);
    expect(created).toEqual([{ rule: 'PAYMENT_AGE_8_PLUS', depotId: D1, agentId: null, period: '2026-11', severity: 'MEDIUM', detail: {} }]);
  });

  it('counts an unreadable source apart, so a partial read is not a quiet day', async () => {
    const { db, created } = fakeDb();
    const noTill = {
      answer: vi.fn(async (p: string, q: Record<string, string>) =>
        q.metric === 'U-05' ? { kind: 'trouble' as const, why: 'server' as const } : (reader(['2026-11-20', '2026-11-22', '2026-11-25']).answer as (a: string, b: Record<string, string>) => unknown)(p, q),
      ),
    };
    const r = await scanFinance(db, noTill as never, NOW);
    expect(r.unreadable).toEqual({ u04: 0, u05: 14, u02: 0 });
    expect(created).toHaveLength(1);
  });

  it('fails, rather than report a quiet week, when no day could be read', async () => {
    const { db } = fakeDb();
    const down = { answer: vi.fn(async () => ({ kind: 'trouble' as const, why: 'server' as const })) };
    await expect(scanFinance(db, down as never, NOW)).rejects.toThrow('could not be read');
  });

  it('counts a day whose answer is not a per-depot split as unreadable', async () => {
    const { db } = fakeDb();
    const plain = { answer: vi.fn(async () => ({ kind: 'ok' as const, data: { ...split([]).data, value: { shortfallIdr: 5 } } })) };
    await expect(scanFinance(db, plain as never, NOW)).rejects.toThrow('could not be read');
  });
});

describe('reading a per-depot answer', () => {
  const answer = split([{ depotId: D1.toUpperCase(), value: 1 }]).data;
  it('takes the rows, with depot ids in lower case', () => {
    expect(depotRows(answer)).toEqual([{ depotId: D1, value: 1 }]);
  });
  it('is null for an answer that is not ok, or whose rows are not depots', () => {
    expect(depotRows({ ...answer, status: 'belum_ada' })).toBeNull();
    expect(depotRows({ ...answer, value: { byDepot: [{ depotId: 'x', value: 1 }] } })).toBeNull();
    expect(depotRows({ ...answer, value: 3 })).toBeNull();
  });
  it('reads one depot value of U-04, U-05 and U-02, never an unreadable one as 0', () => {
    expect(u04Shortfall({ shortfallIdr: 1200 })).toBe(1200);
    expect(u04Shortfall({ shortfallIdr: 'x' })).toBeNull();
    expect(u05Shortfall({ shiftVariance: { shortfallIdr: 300 } })).toBe(300);
    expect(u05Shortfall({ shiftVariance: { status: 'belum_ada', reason: 'x' } })).toBeNull();
    expect(u02Bucket8({ byAge: { '8+': { totalIdr: 900, count: 3 } } })).toEqual({ totalIdr: 900, count: 3 });
    expect(u02Bucket8({ byAge: { '8+': 700 } })).toEqual({ totalIdr: 700, count: 0 });
    // The shape hydromart really sends (money-metrics.ts tally): amountIdr, not totalIdr.
    expect(u02Bucket8({ byAge: { '8+': { amountIdr: 2_500_000, count: 3 } } })).toEqual({ totalIdr: 2_500_000, count: 3 });
    expect(u02Bucket8({ byAge: {} })).toBeNull();
  });
});
