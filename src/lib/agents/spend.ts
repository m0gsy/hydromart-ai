// AI-29: what each agent has spent this month, from the ledger the guard keeps (llm_spend), and
// the log an agent leaves of its work. Money is micro-rupiah, as everywhere in the guard.
import type { PrismaClient } from '@/generated/prisma/client';
import { LLM_SCOPE, wibMonth } from '@/lib/llm-guard';

/** Spent (settled, or reserved while it runs) per agent id this WIB month. */
export async function monthSpendByAgent(db: Pick<PrismaClient, '$queryRaw'>, now: Date = new Date()): Promise<Map<string, bigint>> {
  const month = wibMonth(now);
  const rows = await db.$queryRaw<{ purpose: string; spent: string }[]>`
    SELECT purpose, SUM(CASE WHEN status = 'SETTLED' THEN actual_micro_idr ELSE reserved_micro_idr END)::text AS spent
    FROM llm_spend
    WHERE scope = ${LLM_SCOPE} AND month = ${month} AND purpose LIKE 'agent:%' AND status IN ('SETTLED', 'RESERVED')
    GROUP BY purpose`;
  return new Map(rows.map((r) => [r.purpose.slice('agent:'.length), BigInt(r.spent)]));
}

const KIND = /^[A-Z][A-Z_]{1,39}$/;
const SUMMARY = /^[A-Za-z0-9:._ ,#=/-]{0,200}$/;

/** One line of an agent's work log: ids and counts, never free text (the shape is checked here and in the database). */
export async function logWork(
  db: Pick<PrismaClient, 'agentWorkLog'>,
  entry: { agentId: string; kind: string; summary: string; outcome: string; costMicroIdr?: bigint; at?: Date },
): Promise<void> {
  if (!KIND.test(entry.kind) || !SUMMARY.test(entry.summary) || !KIND.test(entry.outcome)) {
    throw new Error('a work log line is a kind, an outcome (CAPS_WITH_UNDERSCORES) and a summary of ids and counts');
  }
  await db.agentWorkLog.create({
    data: { agentId: entry.agentId, kind: entry.kind, summary: entry.summary, outcome: entry.outcome, costMicroIdr: entry.costMicroIdr ?? 0n, ...(entry.at ? { at: entry.at } : {}) },
  });
}
