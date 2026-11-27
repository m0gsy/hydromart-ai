import type { PrismaClient } from '@/generated/prisma/client';
import { fromMicro } from '@/lib/agents/rules';
import { LLM_SCOPE, wibMonth } from '@/lib/llm-guard';
import { withLegalEntities } from '@/lib/legal-entity-scope';

import { ASSISTANT_IDS, type AssistantId } from './registry';

/** Spent (settled, or reserved while it runs) per assistant id this WIB month, in micro-rupiah. */
export async function monthSpendByAssistant(db: Pick<PrismaClient, '$queryRaw'>, now: Date = new Date()): Promise<Map<string, bigint>> {
  const month = wibMonth(now);
  const rows = await db.$queryRaw<{ purpose: string; spent: string }[]>`
    SELECT purpose, SUM(CASE WHEN status = 'SETTLED' THEN actual_micro_idr ELSE reserved_micro_idr END)::text AS spent
    FROM llm_spend
    WHERE scope = ${LLM_SCOPE} AND month = ${month} AND purpose LIKE 'assistant:%' AND status IN ('SETTLED', 'RESERVED')
    GROUP BY purpose`;
  return new Map(rows.map((r) => [r.purpose.slice('assistant:'.length), BigInt(r.spent)]));
}

export type CapState = { capIdr: number | null; spentIdr: number; usedPercent: number; /** No cap row, or the cap is used up: no written answer. */ capped: boolean; warn: boolean };

/** Where one assistant stands against its own cap this month. No cap row reads as capped, as the guard fails closed. */
export async function assistantCapState(db: PrismaClient, id: AssistantId, now: Date = new Date()): Promise<CapState> {
  const [cap, spent] = await Promise.all([db.assistantSpendCap.findUnique({ where: { assistantId: id } }), monthSpendByAssistant(db, now)]);
  const used = spent.get(id) ?? 0n;
  const usedPercent = cap && cap.monthlyCapMicroIdr > 0n ? Number((used * 100n) / cap.monthlyCapMicroIdr) : 100;
  return { capIdr: cap ? fromMicro(cap.monthlyCapMicroIdr) : null, spentIdr: fromMicro(used), usedPercent, capped: !cap || used >= cap.monthlyCapMicroIdr, warn: usedPercent >= 80 };
}

export type AssistantUsage = {
  id: AssistantId;
  cap: CapState;
  /** Written answers this month. */
  answers: number;
  /** Per account: a shortened id and a role, never a name. */
  users: { actorId: string; role: string; answers: number; costIdr: number }[];
};

/** The usage view of /tim-ai, from the llm ledger and the answer trail (inside the viewer's own legal entities). */
export async function assistantUsage(db: PrismaClient, legalEntityIds: readonly string[], now: Date = new Date()): Promise<AssistantUsage[]> {
  const from = new Date(`${wibMonth(now)}-01T00:00:00+07:00`);
  const trail = legalEntityIds.length
    ? await withLegalEntities(db, legalEntityIds, (tx) =>
        tx.answerTrail.groupBy({
          by: ['assistant', 'actorId', 'actorRole'],
          where: { assistant: { not: null }, model: { not: null }, createdAt: { gte: from } },
          _count: { _all: true },
          _sum: { costMicroIdr: true },
        }),
      )
    : [];
  return Promise.all(
    ASSISTANT_IDS.map(async (id): Promise<AssistantUsage> => {
      const mine = trail.filter((t) => t.assistant === id);
      return {
        id,
        cap: await assistantCapState(db, id, now),
        answers: mine.reduce((n, t) => n + t._count._all, 0),
        users: mine
          .map((t) => ({ actorId: t.actorId, role: t.actorRole, answers: t._count._all, costIdr: fromMicro(t._sum.costMicroIdr ?? 0n) }))
          .sort((a, b) => b.costIdr - a.costIdr || b.answers - a.answers),
      };
    }),
  );
}

/** Sets one assistant's cap (whole rupiah); the row says who changed it and when. */
export async function setAssistantCap(db: PrismaClient, id: AssistantId, idr: number, changedBy: string): Promise<void> {
  const data = { monthlyCapMicroIdr: BigInt(idr) * 1_000_000n, changedBy, changedAt: new Date() };
  await db.assistantSpendCap.upsert({ where: { assistantId: id }, create: { assistantId: id, ...data }, update: data });
}
