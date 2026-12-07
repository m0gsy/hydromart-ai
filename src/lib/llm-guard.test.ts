import { describe, expect, it } from 'vitest';
import type { PrismaClient } from '@/generated/prisma/client';
import { assertPurpose, decideAgentSpend, decideAssistantSpend, decideSpend, isSwitchedOff, wibMonth } from './llm-guard';

const base = {
  switchedOff: false,
  capMicroIdr: 1_000_000_000_000n, // Rp1,0 juta
  spentMicroIdr: 0n,
  estimateMicroIdr: 500_000n, // Rp0,50
  warnAtPercent: 80,
};

describe('decideSpend', () => {
  it('lets a call through while there is room, with how much of the cap it uses', () => {
    expect(decideSpend({ ...base, spentMicroIdr: 100_000_000_000n })).toEqual({
      ok: true,
      usedPercent: 10,
      warn: false,
    });
  });

  it('warns from the warn share on, and still lets the call through', () => {
    expect(decideSpend({ ...base, spentMicroIdr: 800_000_000_000n })).toMatchObject({ ok: true, warn: true });
  });

  it('lets a call that lands exactly on the cap through, and refuses one past it', () => {
    const full = { ...base, spentMicroIdr: base.capMicroIdr - base.estimateMicroIdr };
    expect(decideSpend(full)).toMatchObject({ ok: true, usedPercent: 100 });
    expect(decideSpend({ ...full, spentMicroIdr: full.spentMicroIdr + 1n })).toEqual({
      ok: false,
      refusal: 'CAPPED',
    });
  });

  it('refuses everything with no cap set, or a cap of zero: the cap fails closed', () => {
    expect(decideSpend({ ...base, capMicroIdr: null })).toEqual({ ok: false, refusal: 'NO_CAP' });
    expect(decideSpend({ ...base, capMicroIdr: 0n })).toEqual({ ok: false, refusal: 'NO_CAP' });
  });

  it('refuses while switched off, whatever the room', () => {
    expect(decideSpend({ ...base, switchedOff: true })).toEqual({ ok: false, refusal: 'SWITCHED_OFF' });
  });
});

describe('isSwitchedOff', () => {
  it('reads as engaged when the switches cannot be read', async () => {
    const broken = {
      killSwitch: { count: () => Promise.reject(new Error('ECONNREFUSED')) },
    } as unknown as PrismaClient;
    await expect(isSwitchedOff(broken, 'ask')).resolves.toBe(true);
  });
});

describe('wibMonth', () => {
  it('turns the month at midnight WIB, not at midnight UTC', () => {
    expect(wibMonth(new Date('2026-11-30T16:59:59.999Z'))).toBe('2026-11');
    expect(wibMonth(new Date('2026-11-30T17:00:00.000Z'))).toBe('2026-12');
    expect(wibMonth(new Date('2026-12-31T17:00:00.000Z'))).toBe('2027-01');
  });
});

describe('decideAgentSpend', () => {
  const room = { agentCapMicroIdr: 375_000_000_000n, agentSpentMicroIdr: 0n, teamCapMicroIdr: 1_500_000_000_000n, teamSpentMicroIdr: 0n, estimateMicroIdr: 500_000n };

  it('lets a call through inside both caps, and ignores a cap that is not set', () => {
    expect(decideAgentSpend(room)).toEqual({ ok: true });
    expect(decideAgentSpend({ ...room, agentCapMicroIdr: null, teamCapMicroIdr: null, agentSpentMicroIdr: 9n * 10n ** 15n })).toEqual({ ok: true });
  });

  it('refuses a call that would pass the agent cap, exactly at the line', () => {
    const edge = { ...room, agentSpentMicroIdr: room.agentCapMicroIdr! - room.estimateMicroIdr };
    expect(decideAgentSpend(edge)).toEqual({ ok: true });
    expect(decideAgentSpend({ ...edge, agentSpentMicroIdr: edge.agentSpentMicroIdr + 1n })).toEqual({ ok: false, refusal: 'CAPPED_AGENT' });
  });

  it('refuses a call that would pass the team cap although the agent is inside its own', () => {
    expect(decideAgentSpend({ ...room, teamSpentMicroIdr: room.teamCapMicroIdr! })).toEqual({ ok: false, refusal: 'CAPPED_AGENT' });
  });
});

describe('the video render switch (AI-18d)', () => {
  it('is a switch scope, stopped by itself and by `all`, but never an LLM purpose', async () => {
    const engaged = (scopes: string[]) => ({ killSwitch: { count: async ({ where }: { where: { scope: { in: string[] } } }) => where.scope.in.filter((s) => scopes.includes(s)).length } }) as unknown as PrismaClient;
    expect(await isSwitchedOff(engaged(['video:render']), 'video:render')).toBe(true);
    expect(await isSwitchedOff(engaged(['all']), 'video:render')).toBe(true);
    expect(await isSwitchedOff(engaged(['assistant:sdm']), 'video:render')).toBe(false);
    expect(() => assertPurpose('video:render')).toThrow();
    await expect(isSwitchedOff(engaged([]), 'video:clips')).rejects.toThrow();
  });
});

describe('assistant purposes (AI-21)', () => {
  it('accepts assistant:<id> and still refuses anything else', () => {
    for (const ok of ['assistant:keuangan', 'assistant:sdm', 'agent:keuangan', 'ask', 'eval']) expect(() => assertPurpose(ok)).not.toThrow();
    for (const bad of ['assistant:', 'assistant:Keuangan', 'assistant:a b', 'assistants:x', 'assistant:keuangan:2']) expect(() => assertPurpose(bad)).toThrow();
  });

  it('one assistant is switched off by its own switch and by `all`, not by another assistant or an agent of the same name', async () => {
    const engaged = (scopes: string[]) => ({ killSwitch: { count: async ({ where }: { where: { scope: { in: string[] } } }) => where.scope.in.filter((s) => scopes.includes(s)).length } }) as unknown as PrismaClient;
    expect(await isSwitchedOff(engaged(['assistant:keuangan']), 'assistant:keuangan')).toBe(true);
    expect(await isSwitchedOff(engaged(['assistant:keuangan']), 'assistant:sdm')).toBe(false);
    expect(await isSwitchedOff(engaged(['agent:keuangan']), 'assistant:keuangan')).toBe(false);
    expect(await isSwitchedOff(engaged(['all']), 'assistant:sdm')).toBe(true);
  });
});

describe('decideAssistantSpend', () => {
  const room = { capMicroIdr: 300_000_000_000n, spentMicroIdr: 0n, estimateMicroIdr: 500_000n };

  it('lets a call through inside the cap, exactly at the line, and refuses one past it', () => {
    expect(decideAssistantSpend(room)).toEqual({ ok: true });
    const edge = { ...room, spentMicroIdr: room.capMicroIdr - room.estimateMicroIdr };
    expect(decideAssistantSpend(edge)).toEqual({ ok: true });
    expect(decideAssistantSpend({ ...edge, spentMicroIdr: edge.spentMicroIdr + 1n })).toEqual({ ok: false, refusal: 'CAPPED_ASSISTANT' });
  });

  it('fails closed: no cap row, or a cap of zero, is a refusal (unlike an agent)', () => {
    expect(decideAssistantSpend({ ...room, capMicroIdr: null })).toEqual({ ok: false, refusal: 'CAPPED_ASSISTANT' });
    expect(decideAssistantSpend({ ...room, capMicroIdr: 0n })).toEqual({ ok: false, refusal: 'CAPPED_ASSISTANT' });
    expect(decideAgentSpend({ agentCapMicroIdr: null, agentSpentMicroIdr: 0n, teamCapMicroIdr: null, teamSpentMicroIdr: 0n, estimateMicroIdr: 1n })).toEqual({ ok: true });
  });
});
