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
const LABEL = /^[A-Za-z0-9:._ ,#=/()-]{1,80}$/;
const REF = /^[A-Za-z0-9:._#=/-]{1,120}$/;
const REF_ID = /^[A-Za-z0-9:._-]{1,64}$/;

export type WorkSource = { label: string; ref: string };
/** What an agent used: at most 10 `{label, ref}`, short names and ids, as the database also checks. */
export const sourcesOk = (s: readonly WorkSource[]): boolean => s.length <= 10 && s.every((x) => LABEL.test(x.label) && REF.test(x.ref) && Object.keys(x).length === 2);
const SUMMARY = /^[A-Za-z0-9:._ ,#=/-]{0,200}$/;

/** One line of an agent's work log: ids and counts, never free text (the shape is checked here and in the database). */
export async function logWork(
  db: Pick<PrismaClient, 'agentWorkLog'>,
  entry: {
    agentId: string;
    kind: string;
    summary: string;
    outcome: string;
    costMicroIdr?: bigint;
    at?: Date;
    /** AK-9a: what the agent used; what the line is about (both or neither); and whether it holds names or personal data. */
    sources?: readonly WorkSource[];
    ref?: { type: string; id: string };
    sensitive?: boolean;
  },
): Promise<void> {
  if (!KIND.test(entry.kind) || !SUMMARY.test(entry.summary) || !KIND.test(entry.outcome)) {
    throw new Error('a work log line is a kind, an outcome (CAPS_WITH_UNDERSCORES) and a summary of ids and counts');
  }
  if (entry.sources && !sourcesOk(entry.sources)) throw new Error('work log sources are at most 10 { label, ref } of short names and ids');
  if (entry.ref && !(KIND.test(entry.ref.type) && REF_ID.test(entry.ref.id))) throw new Error('a work log reference is a kind in CAPS and an id');
  await db.agentWorkLog.create({
    data: {
      agentId: entry.agentId,
      kind: entry.kind,
      summary: entry.summary,
      outcome: entry.outcome,
      costMicroIdr: entry.costMicroIdr ?? 0n,
      ...(entry.at ? { at: entry.at } : {}),
      ...(entry.sources ? { sources: entry.sources.map((x) => ({ label: x.label, ref: x.ref })) } : {}),
      ...(entry.ref ? { refType: entry.ref.type, refId: entry.ref.id } : {}),
      ...(entry.sensitive ? { sensitive: true } : {}),
    },
  });
}


/** Spent per agent id over the 7 days before `now` (the rate behind "plafon terlewati sekitar"). */
export async function weekSpendByAgent(db: Pick<PrismaClient, '$queryRaw'>, now: Date = new Date()): Promise<Map<string, bigint>> {
  const from = new Date(now.getTime() - 7 * 86_400_000);
  const rows = await db.$queryRaw<{ purpose: string; spent: string }[]>`
    SELECT purpose, SUM(CASE WHEN status = 'SETTLED' THEN actual_micro_idr ELSE reserved_micro_idr END)::text AS spent
    FROM llm_spend
    WHERE scope = ${LLM_SCOPE} AND purpose LIKE 'agent:%' AND status IN ('SETTLED', 'RESERVED') AND created_at >= ${from} AND created_at <= ${now}
    GROUP BY purpose`;
  return new Map(rows.map((r) => [r.purpose.slice('agent:'.length), BigInt(r.spent)]));
}

/** The whole team's spend per WIB day in [from, to): `day` is YYYY-MM-DD. */
export async function teamSpendByDay(db: Pick<PrismaClient, '$queryRaw'>, from: Date, to: Date): Promise<Map<string, bigint>> {
  const rows = await db.$queryRaw<{ day: string; spent: string }[]>`
    SELECT ((created_at AT TIME ZONE 'Asia/Jakarta')::date)::text AS day,
           SUM(CASE WHEN status = 'SETTLED' THEN actual_micro_idr ELSE reserved_micro_idr END)::text AS spent
    FROM llm_spend
    WHERE scope = ${LLM_SCOPE} AND purpose LIKE 'agent:%' AND status IN ('SETTLED', 'RESERVED') AND created_at >= ${from} AND created_at < ${to}
    GROUP BY 1`;
  return new Map(rows.map((r) => [r.day, BigInt(r.spent)]));
}

/** One agent's spend in [from, to), micro-rupiah. */
export async function agentSpendBetween(db: Pick<PrismaClient, '$queryRaw'>, agentId: string, from: Date, to: Date): Promise<bigint> {
  const [row] = await db.$queryRaw<{ spent: string | null }[]>`
    SELECT SUM(CASE WHEN status = 'SETTLED' THEN actual_micro_idr ELSE reserved_micro_idr END)::text AS spent
    FROM llm_spend
    WHERE scope = ${LLM_SCOPE} AND purpose = ${`agent:${agentId}`} AND status IN ('SETTLED', 'RESERVED') AND created_at >= ${from} AND created_at < ${to}`;
  return BigInt(row?.spent ?? '0');
}

/** AK-9b: sets one agent's monthly cap and keeps the event row (the one place a cap is written, for a person's form and for an approved proposal). */
export async function writeAgentCap(db: Pick<PrismaClient, 'agentSpendCap' | 'agentSpendCapEvent'>, agentId: string, capMicro: bigint, by: string, at: Date = new Date()): Promise<void> {
  const data = { monthlyCapMicroIdr: capMicro, changedBy: by, changedAt: at };
  await db.agentSpendCap.upsert({ where: { agentId }, create: { agentId, ...data }, update: data });
  await db.agentSpendCapEvent.create({ data: { agentId, ...data } });
}
