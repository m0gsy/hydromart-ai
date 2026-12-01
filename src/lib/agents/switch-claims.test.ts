// AK-4d: the two captions of the switch ("Mematikan agen menolak panggilan model berikutnya milik agen ini. Panggilan yang
// sedang berjalan selesai dulu", and the stop-all confirmation "Setiap agen dimatikan lewat saklarnya sendiri. Tanya AI tetap
// berjalan") say only what these tests prove from control.ts and llm-guard.ts. The switch rows are written by the real
// applyKillSwitch into a fake store, and the real reserveLlmSpend reads that same store: no scope is typed here.
import { describe, expect, it, vi } from 'vitest';

import type { PrismaClient } from '@/generated/prisma/client';

vi.mock('./notice', () => ({ queueAgentNotice: async () => true }));

import { reserveLlmSpend, settleLlmSpend } from '@/lib/llm-guard';
import { stopAgent, stopAll } from './control';

const AGENTS = [
  { id: 'iklan', name: 'Iklan', bossRole: 'MARKETING', build: 'BUILT' },
  { id: 'konten', name: 'Konten', bossRole: 'MARKETING', build: 'BUILT' },
  { id: 'kepatuhan', name: 'Kepatuhan', bossRole: 'DIREKTUR', build: 'NOT_BUILT' },
];

/** A database that keeps the kill switch rows the code writes, and answers the guard's reads from them. */
function fakeDb() {
  const switches = new Map<string, { scope: string; engaged: boolean }>();
  const spend: unknown[] = [];
  const tx = {
    agent: { findMany: async () => AGENTS },
    $executeRaw: async () => 0,
    agentLock: { findUnique: async () => null, upsert: async () => ({}) },
    killSwitch: {
      upsert: async ({ create, update, where }: { create: { scope: string; engaged: boolean }; update: { engaged: boolean }; where: { scope: string } }) => {
        switches.set(where.scope, { ...(switches.get(where.scope) ?? create), engaged: update.engaged });
      },
      count: async ({ where }: { where: { scope: { in: string[] }; engaged: boolean } }) => [...switches.values()].filter((k) => where.scope.in.includes(k.scope) && k.engaged === where.engaged).length,
    },
    killSwitchEvent: { create: async () => ({}) },
    // The guard's reads: a cap with room, nothing spent yet.
    spendCap: { findUnique: async () => ({ monthlyCapMicroIdr: 10n ** 13n, warnAtPercent: 80 }) },
    agentSpendCap: { findUnique: async () => null },
    $queryRaw: async () => [{ spent: '0' }],
    llmSpend: { create: async (a: { data: unknown }) => (spend.push(a.data), { id: `spend-${spend.length}` }) },
  };
  const db = {
    agent: { findUnique: async ({ where }: { where: { id: string } }) => AGENTS.find((a) => a.id === where.id) ?? null },
    $transaction: async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx),
    agentWorkLog: { create: async () => ({}) },
  } as unknown as PrismaClient;
  return { db, switches };
}
const who = { sub: '00000000-0000-4000-8000-000000000001', role: 'DIREKTUR' };
const access = { read: true, manage: true, stop: true, role: 'DIREKTUR' };
const reserve = (db: PrismaClient, purpose: string) => reserveLlmSpend(db, { purpose, estimateMicroIdr: 1_000n, now: new Date('2026-11-18T03:00:00Z') });

describe('what the switch of an agent does', () => {
  it("stopping one agent refuses that agent's next model call and lets another agent's through", async () => {
    const { db, switches } = fakeDb();
    // Nothing is stopped yet: both pass.
    expect(await reserve(db, 'agent:iklan')).toMatchObject({ ok: true });
    expect(await stopAgent(db, who, access, 'iklan', 'cek biaya')).toEqual({ ok: true, done: 'STOPPED' });
    // The only row written is the one the action wrote; the guard reads that very row.
    expect([...switches.values()].filter((k) => k.engaged).length).toBe(1);
    expect(await reserve(db, 'agent:iklan')).toEqual({ ok: false, refusal: 'SWITCHED_OFF' });
    expect(await reserve(db, 'agent:konten')).toMatchObject({ ok: true });
  });

  it('lets a call that already started finish: settling its cost reads no switch at all', async () => {
    // The fake has no killSwitch at all: a settle that looked at the switches would throw here.
    const updateMany = vi.fn(async () => ({ count: 1 }));
    expect(await settleLlmSpend({ llmSpend: { updateMany } } as unknown as PrismaClient, 'id', 5n)).toBe(true);
    expect(updateMany).toHaveBeenCalledOnce();
  });

  it('"Hentikan semua agen" engages the switch of every agent and not the one of Tanya AI or scope all', async () => {
    const { db, switches } = fakeDb();
    expect(await stopAll(db, who, access, 'cek biaya')).toEqual({ ok: true, done: 'STOPPED_ALL' });
    for (const a of AGENTS) expect(await reserve(db, `agent:${a.id}`), a.id).toEqual({ ok: false, refusal: 'SWITCHED_OFF' });
    expect(switches.has('all')).toBe(false);
    // Tanya AI (purpose "ask") is a different purpose and still passes the guard.
    expect(await reserve(db, 'ask')).toMatchObject({ ok: true });
  });

  it('refuses a stop without a reason, and a stop by someone who may not', async () => {
    const { db, switches } = fakeDb();
    expect(await stopAgent(db, who, access, 'iklan', '  ')).toEqual({ ok: false, error: 'REASON_REQUIRED' });
    expect(await stopAgent(db, { ...who, role: 'HR' }, { read: true, manage: false, stop: false, role: 'HR' }, 'iklan', 'x')).toEqual({ ok: false, error: 'NOT_ALLOWED' });
    expect(switches.size).toBe(0);
  });
});
