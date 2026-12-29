import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@/generated/prisma/client';

const tx = vi.hoisted(() => ({ prospect: { count: vi.fn() }, waMessage: { count: vi.fn() }, salesBooking: { count: vi.fn() } }));
const entities = vi.hoisted(() => [] as string[]);
vi.mock('@/lib/legal-entity-scope', () => ({ withLegalEntities: (_db: unknown, ids: string[], work: (t: unknown) => unknown) => (entities.push(...ids), work(tx)) }));

import { morningRound } from './scan';

const NOW = new Date('2026-12-28T23:40:00Z'); // 29 Dec, 06.40 WIB
const D1 = '00000000-0000-4000-8000-0000000000d1';
const CS = '33333333-4444-4555-8666-777777777777';
const SALES = '33333333-4444-4555-8666-777777777778';
const line = (n: 2 | 3, entity: string) => ({
  [`WA${n}_ENABLED`]: 'true',
  [`WA${n}_ACCESS_TOKEN`]: 'A'.repeat(40),
  [`WA${n}_APP_SECRET`]: 's'.repeat(40),
  [`WA${n}_VERIFY_TOKEN`]: 'v'.repeat(40),
  [`WA${n}_PHONE_NUMBER_ID`]: `55566677${n}`,
  [`WA${n}_WABA_ID`]: '100200300',
  [`WA${n}_GRAPH_VERSION`]: 'v21.0',
  [`WA${n}_LEGAL_ENTITY_ID`]: entity,
});
const ENV = {
  ...line(2, CS),
  ...line(3, SALES),
  LEAD_FORM_LEGAL_ENTITY_ID: SALES,
  LEAD_FORM_SECRET: 'f'.repeat(40),
  SALES_SEQUENCES_ENABLED: 'true',
  SALES_BOOKING_ENABLED: 'true',
  SALES_BOOKING_SECRET: 'b'.repeat(40),
  HYDROMART_API_URL: 'https://api.example.test',
  HYDROMART_MACHINE_ID: 'id',
  HYDROMART_MACHINE_SECRET: 'secret',
};
const WORKERS = ['penerima-lead', 'tindak-lanjut', 'penjadwal', 'layanan-pelanggan'];
const SCANS = ['stok-depot', 'kepatuhan', 'sdm-ops'];

const VALUES: Record<string, unknown> = {
  'S-01': { byDepot: [{ depotId: D1.toUpperCase(), lines: 3, lowLines: 1, outLines: 0 }] },
  'Q-01': { byDepot: [{ depotId: D1, code: 'A', tests: [] }] },
  'Q-02': { byDepot: [{ depotId: D1, code: 'A', hold: { active: false } }] },
  'Q-03': { byDepot: [{ depotId: D1, code: 'A', permits: [] }] },
  'V-02': { byDepot: [{ depotId: D1, days: null }] },
  'V-03': { open: 0, overdue: 0, byDepot: [{ depotId: D1, open: 0, overdue: 0 }] },
  'H-02': { rate: { status: 'ok', value: 95, unit: 'persen' } },
};
const readerOf = (over: Record<string, unknown> = {}) => {
  const asked: Record<string, string>[] = [];
  const answer = vi.fn(async (path: string, p: Record<string, string>) => {
    asked.push({ path, ...p });
    const said = over[p.metric!];
    return said ?? { kind: 'ok', data: { status: 'ok', value: VALUES[p.metric!] } };
  });
  return { asked, make: async () => ({ answer }) as never };
};

function fakeDb(o: { stopped?: string[]; doneToday?: string[]; raised?: boolean } = {}) {
  const flags: Record<string, unknown>[] = [];
  const logs: Record<string, unknown>[] = [];
  const events: Record<string, unknown>[] = [];
  const db = {
    opsFlag: { createMany: vi.fn(async ({ data }: { data: Record<string, unknown>[] }) => (o.raised ? { count: 0 } : (flags.push(...data), { count: data.length }))) },
    agent: { findUniqueOrThrow: async ({ where }: { where: { id: string } }) => ({ id: where.id, name: 'Agen', bossRole: 'FINANCE' }) },
    agentWorkLog: {
      count: async ({ where }: { where: { agentId: string; at: { gte: Date } } }) => {
        expect(where.at.gte.toISOString()).toBe('2026-12-28T17:00:00.000Z');
        return o.doneToday?.includes(where.agentId) ? 1 : 0;
      },
      create: async ({ data }: { data: Record<string, unknown> }) => logs.push(data),
    },
    killSwitch: { count: async ({ where }: { where: { scope: string | { in: string[] } } }) => (typeof where.scope === 'string' ? [where.scope] : where.scope.in).filter((s) => o.stopped?.includes(s)).length },
    hdEvent: { createMany: async ({ data }: { data: Record<string, unknown>[] }) => (events.push(...data), { count: data.length }) },
  };
  return { db: db as unknown as PrismaClient, flags, logs, events };
}

beforeEach(() => {
  vi.clearAllMocks();
  entities.length = 0;
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  tx.prospect.count.mockResolvedValue(3);
  tx.waMessage.count.mockResolvedValue(5);
  tx.salesBooking.count.mockResolvedValueOnce(2).mockResolvedValueOnce(1);
});

describe('morningRound', () => {
  it('runs all seven agents: flags, one notice per agent with a new flag, and a work-log line each', async () => {
    const { db, flags, logs, events } = fakeDb();
    const { asked, make } = readerOf();
    expect(await morningRound(db, NOW, ENV, make)).toEqual({ done: [...SCANS, ...WORKERS], skipped: {}, failed: [] });
    expect(flags).toEqual([
      { rule: 'STOCK_LOW', depotId: D1, period: '2026-12-28', severity: 'MEDIUM', agentId: 'stok-depot' },
      { rule: 'WATER_NEVER_TESTED', depotId: null, period: '2026-12', severity: 'MEDIUM', depots: 1, agentId: 'kepatuhan' },
      { rule: 'PERMITS_MISSING', depotId: null, period: '2026-12', severity: 'MEDIUM', depots: 1, agentId: 'kepatuhan' },
      { rule: 'VISITS_NEVER', depotId: null, period: '2026-12', severity: 'MEDIUM', depots: 1, agentId: 'sdm-ops' },
    ]);
    expect(events.map((e) => e.eventId)).toEqual(SCANS.map((id) => `ai-agent-notice:flag:${id}:2026-12-29`));
    expect(logs.map((l) => [l.agentId, l.kind, l.summary, l.outcome])).toEqual([
      ['stok-depot', 'STOCK_SCAN', 'flags=1', 'DONE'],
      ['kepatuhan', 'COMPLIANCE_SCAN', 'flags=2', 'DONE'],
      ['sdm-ops', 'OPERATIONS_SCAN', 'flags=1', 'DONE'],
      ['penerima-lead', 'LEADS_DAY', 'new=3', 'DONE'],
      ['tindak-lanjut', 'FOLLOW_UPS_DAY', 'sent=5', 'DONE'],
      ['penjadwal', 'BOOKINGS_DAY', 'booked=2 today=1', 'DONE'],
      ['layanan-pelanggan', 'ANSWERS_DAY', 'replies=5', 'DONE'],
    ]);
    // Only the metrics the machine account may read, and the attendance of the month that is closed.
    expect(asked.map((a) => `${a.path!.split('/').pop()} ${a.metric}`)).toEqual(['stock S-01', 'stock Q-01', 'stock Q-02', 'stock Q-03', 'visits V-02', 'visits V-03', 'hr H-02']);
    expect(asked.at(-1)).toMatchObject({ period: 'month', date: '2026-11-30' });
    expect(entities).toEqual([SALES, SALES, SALES, CS]);
    // Yesterday in WIB.
    expect(tx.prospect.count.mock.calls[0]![0].where.createdAt).toEqual({ gte: new Date('2026-12-27T17:00:00Z'), lt: new Date('2026-12-28T17:00:00Z') });
  });

  it('does not ask the attendance before the eighth, when HD does not answer it yet', async () => {
    const { asked, make } = readerOf();
    await morningRound({ ...fakeDb().db, agentWorkLog: { count: async () => 0, create: async () => ({}) } } as never, new Date('2027-01-06T23:40:00Z'), ENV, make);
    expect(asked.some((a) => a.metric === 'H-02')).toBe(false);
  });

  it('sends no notice when every flag was raised before', async () => {
    const { db, logs, events } = fakeDb({ raised: true });
    await morningRound(db, NOW, ENV, readerOf().make);
    expect(events).toEqual([]);
    expect(logs[0]).toMatchObject({ summary: 'flags=0', outcome: 'DONE' });
  });

  it.each(['ditahan', 'belum_ada'])('still reports the visits while HD holds the attendance back (%s), but not when it cannot be read', async (status) => {
    const { db, flags } = fakeDb();
    const r = await morningRound(db, NOW, ENV, readerOf({ 'H-02': { kind: 'ok', data: { status, value: null } } }).make);
    expect(r.failed).toEqual([]);
    expect(flags.filter((f) => f.agentId === 'sdm-ops').map((f) => f.rule)).toEqual(['VISITS_NEVER']);
    tx.salesBooking.count.mockResolvedValue(0);
    expect((await morningRound(fakeDb().db, NOW, ENV, readerOf({ 'H-02': { kind: 'trouble', why: 'jawaban' } }).make)).failed).toEqual(['sdm-ops']);
  });

  it('counts the leads of WhatsApp number 3 when there is no web form', async () => {
    const r = await morningRound(fakeDb().db, NOW, { ...ENV, LEAD_FORM_LEGAL_ENTITY_ID: '', LEAD_FORM_SECRET: '' }, readerOf().make);
    expect(r.done).toContain('penerima-lead');
    expect(entities[0]).toBe(SALES);
  });

  it('one agent that cannot read is logged as failed, raises nothing, and the others still run', async () => {
    const { db, flags, logs } = fakeDb();
    // "Belum ada" is also what HD says when a source of its own is down.
    const r = await morningRound(db, NOW, ENV, readerOf({ 'Q-02': { kind: 'ok', data: { status: 'belum_ada', value: null } }, 'S-01': { kind: 'cached', data: { status: 'ok', value: VALUES['S-01'] } } }).make);
    expect(r.failed).toEqual(['stok-depot', 'kepatuhan']);
    expect(r.done).toEqual(['sdm-ops', ...WORKERS]);
    expect(flags.map((f) => f.agentId)).toEqual(['sdm-ops']);
    expect(logs.filter((l) => l.outcome === 'FAILED').map((l) => l.agentId)).toEqual(['stok-depot', 'kepatuhan']);
  });

  it('fails the three scans, not the rest, when no token could be had', async () => {
    const r = await morningRound(fakeDb().db, NOW, ENV, async () => null);
    expect(r).toEqual({ done: WORKERS, skipped: {}, failed: SCANS });
  });

  it('a second run does only what is not done yet', async () => {
    const { asked, make } = readerOf();
    const r = await morningRound(fakeDb({ doneToday: [...SCANS, ...WORKERS.slice(1)] }).db, NOW, ENV, make);
    expect(r.done).toEqual(['penerima-lead']);
    expect(r.skipped['stok-depot']).toBe('done');
    expect(asked).toEqual([]);
  });

  it('skips an agent a person stopped; the model-wide switch stops the scans but not the agents that serve people', async () => {
    const { asked, make } = readerOf();
    const own = await morningRound(fakeDb({ stopped: ['agent:stok-depot', 'agent:layanan-pelanggan'] }).db, NOW, ENV, make);
    expect(own.skipped).toEqual({ 'stok-depot': 'stopped', 'layanan-pelanggan': 'stopped' });
    expect(asked.some((a) => a.metric === 'S-01')).toBe(false);
    tx.salesBooking.count.mockResolvedValue(0);
    const all = await morningRound(fakeDb({ stopped: ['all'] }).db, NOW, ENV, readerOf().make);
    expect(all).toEqual({ done: WORKERS, skipped: Object.fromEntries(SCANS.map((id) => [id, 'stopped'])), failed: [] });
  });

  it('skips an agent whose feature is not set up here', async () => {
    const r = await morningRound(fakeDb().db, NOW, {}, async () => null);
    expect(r.done).toEqual([]);
    expect(Object.values(r.skipped)).toEqual(Array(7).fill('off'));
  });
});
