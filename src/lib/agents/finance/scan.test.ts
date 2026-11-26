import { describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@/generated/prisma/client';
import { scanFinance } from './scan';

const NOW = new Date('2026-11-27T00:00:00Z'); // 27 Nov, 07.00 WIB

/** A database that holds only what the scan touches. */
function fakeDb(existing: { rule: string }[] = []) {
  const created: Record<string, unknown>[] = [];
  const events: Record<string, unknown>[] = [];
  const db = {
    financeSettings: { findUnique: vi.fn(async () => null) },
    financeFlag: {
      count: vi.fn(async ({ where }: { where: { rule: string } }) => existing.filter((e) => e.rule === where.rule).length),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => created.push(data)),
    },
    agentSpendCap: { findMany: vi.fn(async () => []) },
    agentWorkLog: { create: vi.fn(async () => ({})) },
    agent: { findUnique: vi.fn(async () => ({ id: 'keuangan', name: 'Keuangan', bossRole: 'FINANCE' })) },
    hdEvent: { createMany: vi.fn(async ({ data }: { data: Record<string, unknown>[] }) => (events.push(...data), { count: data.length })) },
    $queryRaw: vi.fn(async () => []),
  };
  return { db: db as unknown as PrismaClient, created, events };
}

const envelope = (value: unknown, extra: Record<string, unknown> = {}) => ({
  kind: 'ok' as const,
  data: { metricId: 'M', period: { unit: 'day', from: 'a', to: 'a' }, scope: { depotIds: [], legalEntityIds: [] }, value, status: 'ok' as const, unit: 'Rp', asOf: '2026-11-27T00:00:00Z', ...extra },
});

/** A reader whose U-04 is short on the given days of the window and U-05 never is. */
const reader = (shortOn: string[], u02 = { byAge: { '8+': { totalIdr: 0, count: 0 } } }) => ({
  answer: vi.fn(async (_path: string, p: Record<string, string>) => {
    if (p.metric === 'U-04') return envelope({ shortfallIdr: shortOn.includes(p.date!) ? 20_000 : 0 });
    if (p.metric === 'U-05') return envelope({ shiftVariance: { shifts: 1, shortfallIdr: 0, surplusIdr: 0 } });
    return envelope(u02);
  }),
});

describe('scanFinance', () => {
  it('raises one repeated-shortfall flag, one notice, and writes nothing else', async () => {
    const { db, created, events } = fakeDb();
    const r = await scanFinance(db, reader(['2026-11-20', '2026-11-22', '2026-11-25']) as never, NOW);
    expect(r).toEqual({ created: 1, unreadableDays: 0, readSkipped: false });
    expect(created).toMatchObject([{ rule: 'REPEATED_SHORTFALL', period: '2026-11-20..2026-11-25', severity: 'MEDIUM', depotId: null }]);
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

  it('flags payments waiting 8 days or more above the limit', async () => {
    const { db, created } = fakeDb();
    await scanFinance(db, reader([], { byAge: { '8+': { totalIdr: 2_500_000, count: 6 } } }) as never, NOW);
    expect(created).toMatchObject([{ rule: 'PAYMENT_AGE_8_PLUS', period: '2026-11', detail: { totalIdr: 2_500_000, count: 6, limitIdr: 1_000_000 } }]);
  });

  it('fails, rather than report a quiet week, when no day could be read', async () => {
    const { db } = fakeDb();
    const down = { answer: vi.fn(async () => ({ kind: 'trouble' as const, why: 'server' as const })) };
    await expect(scanFinance(db, down as never, NOW)).rejects.toThrow('could not be read');
  });

  it('runs the spend rule alone when it has no token to read with', async () => {
    const { db } = fakeDb();
    expect(await scanFinance(db, null, NOW)).toEqual({ created: 0, unreadableDays: 0, readSkipped: true });
  });

  it('names the depot when the scope is one depot', async () => {
    const { db, created } = fakeDb();
    const D = '00000000-0000-4000-8000-0000000000d1';
    const one = {
      answer: vi.fn(async (_p: string, p: Record<string, string>) => envelope(p.metric === 'U-04' ? { shortfallIdr: 80_000 } : p.metric === 'U-05' ? { shiftVariance: { shortfallIdr: 0 } } : { byAge: {} }, { scope: { depotIds: [D], legalEntityIds: [] } })),
    };
    await scanFinance(db, one as never, NOW);
    expect(created.every((c) => c.depotId === D)).toBe(true);
    expect(created.map((c) => c.rule)).toContain('LARGE_SHORTFALL');
  });
});
