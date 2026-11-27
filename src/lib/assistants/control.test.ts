import { describe, expect, it } from 'vitest';

import type { PrismaClient } from '@/generated/prisma/client';
import { setAssistantCapChecked, setAssistantSwitch } from '@/lib/agents/control';
import type { TeamAccess } from '@/lib/agents/rules';

const WHO = { sub: '00000000-0000-4000-8000-0000000000a1', role: 'DIREKTUR' };
const access = (over: Partial<TeamAccess> = {}): TeamAccess => ({ read: true, manage: false, stop: false, role: 'DIREKTUR', ...over });

function fake() {
  const log: Record<string, unknown>[] = [];
  const switches: Record<string, unknown>[] = [];
  const caps: Record<string, unknown>[] = [];
  const tx = {
    killSwitch: { upsert: async ({ create }: { create: Record<string, unknown> }) => switches.push({ upsert: create }) },
    killSwitchEvent: { create: async ({ data }: { data: Record<string, unknown> }) => switches.push({ event: data }) },
  };
  const db = {
    $transaction: async (work: (t: typeof tx) => unknown) => work(tx),
    agentWorkLog: { create: async ({ data }: { data: Record<string, unknown> }) => log.push(data) },
    assistantSpendCap: { upsert: async ({ create }: { create: Record<string, unknown> }) => caps.push(create) },
  } as unknown as PrismaClient;
  return { db, log, switches, caps };
}

describe('the kill switch of one assistant', () => {
  it('whoever may stop agents stops and resumes assistant:<id>, with a reason, through the same switch table', async () => {
    const { db, switches, log } = fake();
    expect(await setAssistantSwitch(db, WHO, access({ stop: true }), 'keuangan', true, ' uji ')).toEqual({ ok: true, done: 'ASSISTANT_STOPPED' });
    expect(switches[0]).toMatchObject({ upsert: { scope: 'assistant:keuangan', engaged: true, reason: 'uji' } });
    expect(switches[1]).toMatchObject({ event: { scope: 'assistant:keuangan', engaged: true } });
    expect(await setAssistantSwitch(db, WHO, access({ manage: true }), 'keuangan', false, 'selesai')).toEqual({ ok: true, done: 'ASSISTANT_STARTED' });
    expect(log.map((l) => [l.agentId, l.kind])).toEqual([['assistant:keuangan', 'STOPPED'], ['assistant:keuangan', 'STARTED']]);
  });

  it('refuses a viewer who may not stop, no reason, and an assistant that does not exist', async () => {
    const { db, switches } = fake();
    expect(await setAssistantSwitch(db, WHO, access(), 'sdm', true, 'x')).toEqual({ ok: false, error: 'NOT_ALLOWED' });
    expect(await setAssistantSwitch(db, WHO, access({ stop: true }), 'sdm', true, '  ')).toEqual({ ok: false, error: 'REASON_REQUIRED' });
    expect(await setAssistantSwitch(db, WHO, access({ stop: true }), 'keuangan-2', true, 'x')).toEqual({ ok: false, error: 'NO_AGENT' });
    expect(switches).toEqual([]);
  });
});

describe('the cap of one assistant', () => {
  it('writes a work-log line with ids and the amount on every change', async () => {
    const { db, caps, log } = fake();
    expect(await setAssistantCapChecked(db, WHO, access({ manage: true }), 'sdm', '250000')).toEqual({ ok: true, done: 'CAP_SET' });
    expect(caps[0]).toMatchObject({ assistantId: 'sdm', monthlyCapMicroIdr: 250_000n * 1_000_000n });
    expect(log).toEqual([expect.objectContaining({ agentId: 'assistant:sdm', kind: 'CAP_SET', summary: 'idr=250000', outcome: 'DONE' })]);
  });

  it('refuses without manage, a bad amount and an unknown assistant, and logs nothing', async () => {
    const { db, log } = fake();
    expect(await setAssistantCapChecked(db, WHO, access({ stop: true }), 'sdm', '1000')).toEqual({ ok: false, error: 'NOT_ALLOWED' });
    expect(await setAssistantCapChecked(db, WHO, access({ manage: true }), 'sdm', 'banyak')).toEqual({ ok: false, error: 'BAD_CAP' });
    expect(await setAssistantCapChecked(db, WHO, access({ manage: true }), 'x', '1000')).toEqual({ ok: false, error: 'NO_AGENT' });
    expect(log).toEqual([]);
  });
});
