// AK-4d: the two captions of the switch ("Mematikan agen menolak panggilan model berikutnya ... Panggilan yang sedang berjalan
// selesai dulu", and the stop-all confirmation "Setiap agen dimatikan lewat saklarnya sendiri. Tanya AI tetap berjalan")
// say only what these tests prove from control.ts and llm-guard.ts.
import { describe, expect, it, vi } from 'vitest';

import type { PrismaClient } from '@/generated/prisma/client';

const applied = vi.hoisted(() => [] as { scope: string; engaged: boolean }[]);
vi.mock('./notice', () => ({ queueAgentNotice: async () => true }));
vi.mock('@/lib/llm-guard', async (orig) => ({ ...(await orig<typeof import('@/lib/llm-guard')>()), applyKillSwitch: async (_tx: unknown, c: { scope: string; engaged: boolean }) => void applied.push({ scope: c.scope, engaged: c.engaged }) }));

import { decideSpend, settleLlmSpend } from '@/lib/llm-guard';
import { stopAgent, stopAll } from './control';

const AGENTS = [
  { id: 'iklan', name: 'Iklan', bossRole: 'MARKETING', build: 'BUILT' },
  { id: 'konten', name: 'Konten', bossRole: 'MARKETING', build: 'BUILT' },
  { id: 'kepatuhan', name: 'Kepatuhan', bossRole: 'DIREKTUR', build: 'NOT_BUILT' },
];
const tx = { agent: { findMany: async () => AGENTS }, $executeRaw: async () => 0, agentLock: { findUnique: async () => null, upsert: async () => ({}) } };
const db = {
  agent: { findUnique: async ({ where }: { where: { id: string } }) => AGENTS.find((a) => a.id === where.id) ?? null },
  $transaction: async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx),
  agentWorkLog: { create: async () => ({}) },
} as unknown as PrismaClient;
const who = { sub: '00000000-0000-4000-8000-000000000001', role: 'DIREKTUR' };
const access = { read: true, manage: true, stop: true, role: 'DIREKTUR' };

describe('what the switch of an agent does', () => {
  it('refuses the next model call of a switched-off purpose, whatever the room under the cap', () => {
    expect(decideSpend({ switchedOff: true, capMicroIdr: 10n ** 12n, spentMicroIdr: 0n, estimateMicroIdr: 1n, warnAtPercent: 80 })).toEqual({ ok: false, refusal: 'SWITCHED_OFF' });
  });

  it('stopping one agent engages its own switch (agent:<id>) and nothing else', async () => {
    applied.length = 0;
    expect(await stopAgent(db, who, access, 'iklan', 'cek biaya')).toEqual({ ok: true, done: 'STOPPED' });
    expect(applied).toEqual([{ scope: 'agent:iklan', engaged: true }]);
  });

  it('lets a call that already started finish: settling its cost reads no switch at all', async () => {
    // The fake has no killSwitch at all: a settle that looked at the switches would throw here.
    const updateMany = vi.fn(async () => ({ count: 1 }));
    expect(await settleLlmSpend({ llmSpend: { updateMany } } as unknown as PrismaClient, 'id', 5n)).toBe(true);
    expect(updateMany).toHaveBeenCalledOnce();
  });

  it('"Hentikan semua agen" engages the switch of every agent and never scope all, so Tanya AI keeps running', async () => {
    applied.length = 0;
    expect(await stopAll(db, who, access, 'cek biaya')).toEqual({ ok: true, done: 'STOPPED_ALL' });
    expect(applied.map((a) => a.scope).sort()).toEqual(['agent:iklan', 'agent:kepatuhan', 'agent:konten']);
    expect(applied.every((a) => a.engaged)).toBe(true);
    expect(applied.some((a) => a.scope === 'all' || a.scope.startsWith('ask'))).toBe(false);
  });

  it('refuses a stop without a reason, and a stop by someone who may not', async () => {
    applied.length = 0;
    expect(await stopAgent(db, who, access, 'iklan', '  ')).toEqual({ ok: false, error: 'REASON_REQUIRED' });
    expect(await stopAgent(db, { ...who, role: 'HR' }, { read: true, manage: false, stop: false, role: 'HR' }, 'iklan', 'x')).toEqual({ ok: false, error: 'NOT_ALLOWED' });
    expect(applied).toEqual([]);
  });
});
