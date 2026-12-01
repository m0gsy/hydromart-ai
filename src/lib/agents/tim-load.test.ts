import { describe, expect, it, vi } from 'vitest';

import type { PrismaClient } from '@/generated/prisma/client';

vi.mock('./registry', () => ({
  loadTeam: async () => ({
    teamCapIdr: 7_400_000,
    teamSpentIdr: 1_500_000,
    rows: [
      { id: 'iklan', name: 'Iklan', bossRole: 'MARKETING', description: 'd', built: true, chip: 'AKTIF', lock: null, capIdr: 1_500_000, spentIdr: 1_420_000 },
      { id: 'konten', name: 'Konten', bossRole: 'MARKETING', description: 'd', built: true, chip: 'DIHENTIKAN', lock: { lockedByRole: 'MARKETING' }, capIdr: 1_500_000, spentIdr: 100_000 },
      { id: 'kepatuhan', name: 'Kepatuhan', bossRole: 'DIREKTUR', description: 'd', built: false, chip: 'BELUM_DIBANGUN', lock: null, capIdr: null, spentIdr: 0 },
    ],
  }),
}));
vi.mock('@/lib/db', () => ({ prisma: {} }));

import { loadTim } from './tim-load';
import { CONTROL_KINDS } from './tim';

const NOW = new Date('2026-11-18T03:00:00Z');
const LOG = [
  // newest first, as the query orders them
  { agentId: 'iklan', kind: 'STOPPED', summary: 'by=MARKETING', outcome: 'DONE', at: new Date('2026-11-18T02:00:00Z') },
  { agentId: 'iklan', kind: 'AD_DRAFT', summary: 'campaign=c1', outcome: 'FAILED', at: new Date('2026-11-18T00:40:00Z') },
  { agentId: 'konten', kind: 'CONTENT_DRAFT', summary: 'n=1', outcome: 'DONE', at: new Date('2026-11-17T08:45:00Z') },
];

function fakeDb() {
  const queries: unknown[] = [];
  const db = {
    agentWorkLog: {
      findMany: async (q: { where: { kind: { notIn: string[] } }; distinct: string[] }) => {
        queries.push(q);
        const seen = new Set<string>();
        return LOG.filter((l) => !q.where.kind.notIn.includes(l.kind)).filter((l) => !seen.has(l.agentId) && !!seen.add(l.agentId));
      },
    },
    killSwitch: { findMany: async () => [{ scope: 'agent:konten', changedAt: new Date('2026-11-12T01:00:00Z') }] },
    agentLock: { findMany: async () => [{ agentId: 'konten', lockedAt: new Date('2026-11-12T01:00:00Z') }] },
    $queryRaw: async () => [{ purpose: 'agent:iklan', spent: '400000000000' }],
  } as unknown as PrismaClient;
  return { db, queries };
}

describe('loadTim', () => {
  it('takes the latest work that is not a control entry: a stop of a person is not what the agent did', async () => {
    const { db, queries } = fakeDb();
    const tim = await loadTim(db, NOW);
    expect((queries[0] as { where: { kind: { notIn: string[] } } }).where.kind.notIn).toEqual([...CONTROL_KINDS]);
    const iklan = tim.rows.find((r) => r.id === 'iklan');
    // Newest line is STOPPED (a control entry); the failed AD_DRAFT behind it is the latest work.
    expect(iklan?.lastWork?.kind).toBe('AD_DRAFT');
    expect(iklan?.status).toBe('GAGAL');
    expect(iklan?.reasons).toEqual([{ kind: 'cost', percent: 95 }, { kind: 'failed' }]);
    expect(iklan?.weekSpentIdr).toBe(400_000);
  });

  it('says who switched an agent off and since when, from the kill switch and the lock rows, and leaves the rest empty', async () => {
    const tim = await loadTim(fakeDb().db, NOW);
    const konten = tim.rows.find((r) => r.id === 'konten');
    expect(konten?.status).toBe('DIJEDA');
    expect(konten?.offSince).toEqual(new Date('2026-11-12T01:00:00Z'));
    expect(konten?.lockedAt).toEqual(new Date('2026-11-12T01:00:00Z'));
    const none = tim.rows.find((r) => r.id === 'kepatuhan');
    expect(none?.lastWork).toBeNull();
    expect(none?.needsCheck).toBe(false);
    expect(none?.offSince).toBeNull();
  });
});
