import type { PrismaClient } from '@/generated/prisma/client';
import { withLegalEntities } from '@/lib/legal-entity-scope';

/**
 * AI-21: the caps protect the money in total; these stop one account (or a stolen session) from
 * using a whole cap. Written answers: at most 20 an hour and 100 a day per account, across all
 * assistants, counted from the answer trail. Asks of any kind: 60 an hour, in memory.
 * ponytail: the in-memory count is per server process; a second instance doubles it, which the
 * trail count (the one that protects the money) does not. The 20 an hour and 100 a day count runs
 * under the viewer's own legal-entity RLS, so it can undercount when their scope changes; the 60 an
 * hour in memory, the assistant cap and the global cap still bind.
 */
export const LLM_PER_HOUR = 20;
export const LLM_PER_DAY = 100;
export const ASKS_PER_HOUR = 60;
export const TOO_MANY = 'Sudah banyak pertanyaan dalam satu jam. Coba lagi nanti.';

const HOUR = 3_600_000;

/** The rule alone. */
export const withinLlmLimits = (lastHour: number, lastDay: number): boolean => lastHour < LLM_PER_HOUR && lastDay < LLM_PER_DAY;

/** Asks per account in the last hour, remembered in this process. */
export class AskLimiter {
  private readonly hits = new Map<string, number[]>();

  constructor(private readonly limit = ASKS_PER_HOUR) {}

  /** Counts this ask; false when the account is past the limit (the ask is then not counted). */
  admit(actor: string, now: number): boolean {
    const recent = (this.hits.get(actor) ?? []).filter((t) => now - t < HOUR);
    if (recent.length >= this.limit) {
      this.hits.set(actor, recent);
      return false;
    }
    this.hits.set(actor, [...recent, now]);
    // Forget accounts that have been quiet for an hour, so the map does not grow for ever.
    if (this.hits.size > 1000) for (const [key, times] of this.hits) if (times.every((t) => now - t >= HOUR)) this.hits.delete(key);
    return true;
  }
}

/** True when this account may have one more written answer, by the trail inside the viewer's own legal entities. */
export async function mayAskLlm(db: PrismaClient, legalEntityIds: readonly string[], actorId: string, now: number): Promise<boolean> {
  const since = (ms: number) => new Date(now - ms);
  const [lastHour, lastDay] = await withLegalEntities(db, legalEntityIds, (tx) => {
    const count = (from: Date) => tx.answerTrail.count({ where: { actorId: actorId.toLowerCase(), assistant: { not: null }, model: { not: null }, createdAt: { gte: from } } });
    return Promise.all([count(since(HOUR)), count(since(24 * HOUR))]);
  });
  return withinLlmLimits(lastHour, lastDay);
}
