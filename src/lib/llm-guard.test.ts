import { describe, expect, it } from 'vitest';
import type { PrismaClient } from '@/generated/prisma/client';
import { decideAgentSpend, decideSpend, isSwitchedOff, wibMonth } from './llm-guard';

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
