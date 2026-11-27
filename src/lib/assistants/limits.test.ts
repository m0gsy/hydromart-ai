import { describe, expect, it } from 'vitest';

import type { PrismaClient } from '@/generated/prisma/client';

import { AskLimiter, LLM_PER_DAY, LLM_PER_HOUR, mayAskLlm, withinLlmLimits } from './limits';

describe('withinLlmLimits', () => {
  it('lets 19 an hour and 99 a day through, and stops at 20 and 100', () => {
    expect(withinLlmLimits(LLM_PER_HOUR - 1, LLM_PER_DAY - 1)).toBe(true);
    expect(withinLlmLimits(LLM_PER_HOUR, 0)).toBe(false);
    expect(withinLlmLimits(0, LLM_PER_DAY)).toBe(false);
  });
});

describe('AskLimiter', () => {
  it('counts per account in the last hour, and forgets after it', () => {
    const limiter = new AskLimiter(3);
    const t = 1_000_000;
    expect([1, 2, 3, 4].map((i) => limiter.admit('a', t + i))).toEqual([true, true, true, false]);
    expect(limiter.admit('b', t)).toBe(true);
    expect(limiter.admit('a', t + 3_600_000 + 1)).toBe(true);
  });
});

describe('mayAskLlm', () => {
  it('counts the account answers of the hour and of the day inside its own legal entities', async () => {
    const asked: { actorId: string; from: number }[] = [];
    const tx = {
      $executeRaw: async () => 0,
      answerTrail: {
        count: async ({ where }: { where: { actorId: string; assistant: unknown; model: unknown; createdAt: { gte: Date } } }) => {
          asked.push({ actorId: where.actorId, from: where.createdAt.gte.getTime() });
          return where.createdAt.gte.getTime() > 1_000_000_000 - 3_600_000 - 1 ? 20 : 0;
        },
      },
    };
    const db = { $transaction: async (work: (t: typeof tx) => unknown) => work(tx) } as unknown as PrismaClient;
    expect(await mayAskLlm(db, ['00000000-0000-4000-8000-0000000000e1'], '00000000-0000-4000-8000-0000000000A1', 1_000_000_000)).toBe(false);
    expect(asked.map((a) => a.actorId)).toEqual(['00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-0000000000a1']);
    expect(asked.map((a) => 1_000_000_000 - a.from)).toEqual([3_600_000, 86_400_000]);
  });
});
