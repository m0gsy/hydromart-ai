import type { Prisma, PrismaClient } from '@/generated/prisma/client';

/**
 * The money and the off switch in front of every LLM call (Plan Eksekusi AI-4): a call is made
 * only after a reservation against the month's cap succeeds, and no reservation is made while
 * a kill switch covering it is engaged. The vendor is not chosen yet (#6); nothing here
 * depends on which one it will be.
 *
 * Every function here that throws means "do not make the call": a caller that catches and
 * carries on would spend without a reservation. Callers authorise the person first; these
 * functions trust whoever holds the database client.
 */

/** The cap every LLM call counts against, Tanya AI and agents alike. */
export const LLM_SCOPE = 'llm';

/** `ask` (Tanya AI), `eval` (the evaluation harness, AI-8), `agent:<id>` (the agent registry, AI-29) or `assistant:<id>` (the role assistants, AI-21). */
const PURPOSE = /^(ask|eval|agent:[a-z0-9-]{1,64}|assistant:[a-z0-9-]{1,64})$/;

/** A reason as a person writes it: required, and bounded like the column. */
const MAX_REASON = 500;

/** The team cap: what all agents together may spend (beside the global `llm` cap, which stays). */
export const TEAM_SCOPE = 'agent-team';

/** CAPPED_AGENT: the agent's own cap, or the team's, would be passed (AI-29). CAPPED_ASSISTANT: the assistant's own cap would be passed, or it has none (AI-21). */
export type Refusal = 'SWITCHED_OFF' | 'NO_CAP' | 'CAPPED' | 'CAPPED_AGENT' | 'CAPPED_ASSISTANT';

export type Decision =
  | { ok: true; usedPercent: number; warn: boolean }
  | { ok: false; refusal: Refusal };

export type Reservation =
  | { ok: true; id: string; usedPercent: number; warn: boolean }
  | { ok: false; refusal: Refusal };

/** The calendar month in WIB (UTC+7, no daylight saving), as `YYYY-MM`. */
export function wibMonth(at: Date): string {
  return new Date(at.getTime() + 7 * 3_600_000).toISOString().slice(0, 7);
}

/** The rules alone, so they are tested without a database. */
export function decideSpend(input: {
  switchedOff: boolean;
  capMicroIdr: bigint | null;
  spentMicroIdr: bigint;
  estimateMicroIdr: bigint;
  warnAtPercent: number;
}): Decision {
  if (input.switchedOff) return { ok: false, refusal: 'SWITCHED_OFF' };
  // No cap set is no permission to spend: the cap fails closed.
  if (input.capMicroIdr === null || input.capMicroIdr <= 0n) return { ok: false, refusal: 'NO_CAP' };
  const after = input.spentMicroIdr + input.estimateMicroIdr;
  if (after > input.capMicroIdr) return { ok: false, refusal: 'CAPPED' };
  const usedPercent = Number((after * 100n) / input.capMicroIdr);
  return { ok: true, usedPercent, warn: usedPercent >= input.warnAtPercent };
}

/**
 * AI-29: whether one more call stays inside an agent's own cap and the team's. A cap that is not
 * set is not in force (the global cap above still is); one that is set holds exactly, as the
 * global one does.
 */
export function decideAgentSpend(input: {
  agentCapMicroIdr: bigint | null;
  agentSpentMicroIdr: bigint;
  teamCapMicroIdr: bigint | null;
  teamSpentMicroIdr: bigint;
  estimateMicroIdr: bigint;
}): { ok: true } | { ok: false; refusal: 'CAPPED_AGENT' } {
  const over = (cap: bigint | null, spent: bigint) => cap !== null && spent + input.estimateMicroIdr > cap;
  return over(input.agentCapMicroIdr, input.agentSpentMicroIdr) || over(input.teamCapMicroIdr, input.teamSpentMicroIdr)
    ? { ok: false, refusal: 'CAPPED_AGENT' }
    : { ok: true };
}

/**
 * AI-21: whether one more call stays inside a role assistant's own cap. Unlike an agent, an
 * assistant with no cap row is refused: it fails closed (the global cap still applies on top).
 */
export function decideAssistantSpend(input: {
  capMicroIdr: bigint | null;
  spentMicroIdr: bigint;
  estimateMicroIdr: bigint;
}): { ok: true } | { ok: false; refusal: 'CAPPED_ASSISTANT' } {
  return input.capMicroIdr === null || input.capMicroIdr <= 0n || input.spentMicroIdr + input.estimateMicroIdr > input.capMicroIdr
    ? { ok: false, refusal: 'CAPPED_ASSISTANT' }
    : { ok: true };
}

export function assertPurpose(purpose: string): void {
  if (!PURPOSE.test(purpose)) throw new Error(`not an LLM purpose: ${JSON.stringify(purpose)}`);
}

/** Switches of work that is not an LLM call: `video:render` (making videos, AI-18d). An LLM call never takes one as its purpose. */
const OTHER_SCOPES: ReadonlySet<string> = new Set(['video:render']);
const assertScope = (scope: string): void => {
  if (!OTHER_SCOPES.has(scope)) assertPurpose(scope);
};

/**
 * True when `all` or this purpose's own switch is engaged, and true when the switches cannot
 * be read: a switch nobody can see must not read as off.
 */
export async function isSwitchedOff(db: PrismaClient, purpose: string): Promise<boolean> {
  assertScope(purpose);
  try {
    const engaged = await db.killSwitch.count({
      where: { scope: { in: ['all', purpose] }, engaged: true },
    });
    return engaged > 0;
  } catch (error) {
    console.error('llm-guard: kill switches unreadable, treating as engaged', error);
    return true;
  }
}

/**
 * Whether an agent that calls no model (WhatsApp answers, leads, bookings) was stopped by its own switch. The scope `all` is
 * about model calls and does not stop it. Unreadable switches throw: the job is tried again, nothing is guessed.
 */
export const isAgentStopped = async (db: Pick<PrismaClient, 'killSwitch'>, agentId: string): Promise<boolean> =>
  (await db.killSwitch.count({ where: { scope: `agent:${agentId}`, engaged: true } })) > 0;

/** Flips a switch and keeps the flip in kill_switch_events, inside the transaction the caller holds. */
export async function applyKillSwitch(
  tx: Prisma.TransactionClient,
  change: { scope: string; engaged: boolean; reason: string; changedBy: string },
): Promise<void> {
  if (change.scope !== 'all') assertScope(change.scope);
  const reason = change.reason.trim();
  if (!reason || reason.length > MAX_REASON) {
    throw new Error(`a kill switch change needs a reason of 1 to ${MAX_REASON} characters`);
  }
  const data = { engaged: change.engaged, reason, changedBy: change.changedBy, changedAt: new Date() };
  await tx.killSwitch.upsert({ where: { scope: change.scope }, create: { scope: change.scope, ...data }, update: data });
  await tx.killSwitchEvent.create({ data: { scope: change.scope, ...data } });
}

/** Flips a switch and keeps the flip in kill_switch_events, in one transaction. */
export async function setKillSwitch(
  db: PrismaClient,
  change: { scope: string; engaged: boolean; reason: string; changedBy: string },
): Promise<void> {
  await db.$transaction((tx) => applyKillSwitch(tx, change));
}

/**
 * Reserves `estimateMicroIdr` of this month's cap for one call. Refused while switched off,
 * with no cap set, or when the reservation would go past the cap. Reservations take turns
 * under a transaction lock, and what is already spent is read in one statement, so a settle
 * landing in between cannot drop a reservation out of the sum.
 */
export async function reserveLlmSpend(
  db: PrismaClient,
  request: { purpose: string; estimateMicroIdr: bigint; now?: Date },
): Promise<Reservation> {
  assertPurpose(request.purpose);
  // A zero estimate would let any number of calls through a full cap.
  if (request.estimateMicroIdr <= 0n) throw new Error('an LLM call needs a positive estimate');
  const month = wibMonth(request.now ?? new Date());
  return db.$transaction(
    async (tx) => {
      // A queue behind the lock fails fast and refuses, instead of holding pooled connections.
      await tx.$executeRaw`SET LOCAL lock_timeout = '3s'`;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`llm_spend:${LLM_SCOPE}`}))`;
      const switches = await tx.killSwitch.count({
        where: { scope: { in: ['all', request.purpose] }, engaged: true },
      });
      const cap = await tx.spendCap.findUnique({ where: { scope: LLM_SCOPE } });
      const [spent] = await tx.$queryRaw<{ spent: string }[]>`
        SELECT COALESCE(SUM(CASE WHEN status = 'SETTLED' THEN actual_micro_idr ELSE reserved_micro_idr END), 0)::text AS spent
        FROM llm_spend
        WHERE scope = ${LLM_SCOPE} AND month = ${month} AND status IN ('SETTLED', 'RESERVED')`;
      const decision = decideSpend({
        switchedOff: switches > 0,
        capMicroIdr: cap?.monthlyCapMicroIdr ?? null,
        spentMicroIdr: BigInt(spent?.spent ?? '0'),
        estimateMicroIdr: request.estimateMicroIdr,
        warnAtPercent: cap?.warnAtPercent ?? 80,
      });
      if (!decision.ok) return decision;
      if (request.purpose.startsWith('agent:')) {
        // Same lock, same month: an agent's own spend and the whole team's (every `agent:` purpose).
        const [agentCap, teamCap] = await Promise.all([
          tx.agentSpendCap.findUnique({ where: { agentId: request.purpose.slice('agent:'.length) } }),
          tx.spendCap.findUnique({ where: { scope: TEAM_SCOPE } }),
        ]);
        const [agent] = await tx.$queryRaw<{ spent: string }[]>`
          SELECT COALESCE(SUM(CASE WHEN status = 'SETTLED' THEN actual_micro_idr ELSE reserved_micro_idr END), 0)::text AS spent
          FROM llm_spend
          WHERE scope = ${LLM_SCOPE} AND month = ${month} AND purpose = ${request.purpose} AND status IN ('SETTLED', 'RESERVED')`;
        const [team] = await tx.$queryRaw<{ spent: string }[]>`
          SELECT COALESCE(SUM(CASE WHEN status = 'SETTLED' THEN actual_micro_idr ELSE reserved_micro_idr END), 0)::text AS spent
          FROM llm_spend
          WHERE scope = ${LLM_SCOPE} AND month = ${month} AND purpose LIKE 'agent:%' AND status IN ('SETTLED', 'RESERVED')`;
        const agentDecision = decideAgentSpend({
          agentCapMicroIdr: agentCap?.monthlyCapMicroIdr ?? null,
          agentSpentMicroIdr: BigInt(agent?.spent ?? '0'),
          teamCapMicroIdr: teamCap?.monthlyCapMicroIdr ?? null,
          teamSpentMicroIdr: BigInt(team?.spent ?? '0'),
          estimateMicroIdr: request.estimateMicroIdr,
        });
        if (!agentDecision.ok) return agentDecision;
      }
      if (request.purpose.startsWith('assistant:')) {
        // Same lock, same month: this assistant's own spend against its own cap (not the team's).
        const cap = await tx.assistantSpendCap.findUnique({ where: { assistantId: request.purpose.slice('assistant:'.length) } });
        const [own] = await tx.$queryRaw<{ spent: string }[]>`
          SELECT COALESCE(SUM(CASE WHEN status = 'SETTLED' THEN actual_micro_idr ELSE reserved_micro_idr END), 0)::text AS spent
          FROM llm_spend
          WHERE scope = ${LLM_SCOPE} AND month = ${month} AND purpose = ${request.purpose} AND status IN ('SETTLED', 'RESERVED')`;
        const assistantDecision = decideAssistantSpend({
          capMicroIdr: cap?.monthlyCapMicroIdr ?? null,
          spentMicroIdr: BigInt(own?.spent ?? '0'),
          estimateMicroIdr: request.estimateMicroIdr,
        });
        if (!assistantDecision.ok) return assistantDecision;
      }
      const row = await tx.llmSpend.create({
        data: { scope: LLM_SCOPE, purpose: request.purpose, month, reservedMicroIdr: request.estimateMicroIdr },
      });
      return { ok: true, id: row.id, usedPercent: decision.usedPercent, warn: decision.warn };
    },
    { maxWait: 5_000, timeout: 10_000 },
  );
}

/**
 * Records what the call actually cost. A reservation the stale sweep expired is settled too:
 * the call did happen and its cost belongs in the month, so a late settle can take the month
 * past its cap by what the sweep had freed. That is the one overrun the cap allows, on
 * purpose: the money is already spent, and hiding it would be worse. New calls still meet the
 * cap. False when the reservation was settled before or released by its caller.
 */
export async function settleLlmSpend(db: PrismaClient, id: string, actualMicroIdr: bigint): Promise<boolean> {
  if (actualMicroIdr < 0n) throw new Error('a cost cannot be negative');
  const { count } = await db.llmSpend.updateMany({
    where: { id, status: { in: ['RESERVED', 'EXPIRED'] } },
    data: { status: 'SETTLED', actualMicroIdr, settledAt: new Date() },
  });
  return count === 1;
}

/** Gives the reservation back when the call never happened, finally. False when already closed. */
export async function releaseLlmSpend(db: PrismaClient, id: string): Promise<boolean> {
  const { count } = await db.llmSpend.updateMany({
    where: { id, status: 'RESERVED' },
    data: { status: 'RELEASED', settledAt: new Date() },
  });
  return count === 1;
}

/**
 * A reservation whose call died before it settled keeps its estimate counted, which errs on
 * the safe side; this expires the ones older than `before`, for a periodic sweep, and a late
 * settle of one still counts (settleLlmSpend). An LLM call never takes minutes, so a cutoff
 * of an hour back frees nothing still running.
 */
export async function releaseStaleLlmSpend(db: PrismaClient, before: Date): Promise<number> {
  const { count } = await db.llmSpend.updateMany({
    where: { status: 'RESERVED', createdAt: { lt: before } },
    data: { status: 'EXPIRED', settledAt: new Date() },
  });
  return count;
}
