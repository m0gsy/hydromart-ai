import type { PrismaClient } from '@/generated/prisma/client';

/**
 * The money and the off switch in front of every LLM call (Plan Eksekusi AI-4): a call is made
 * only after a reservation against the month's cap succeeds, and no reservation is made while
 * a kill switch covering it is engaged. The vendor is not chosen yet (#6); nothing here
 * depends on which one it will be.
 */

/** The cap every LLM call counts against, Tanya AI and agents alike. */
export const LLM_SCOPE = 'llm';

/** `ask` (Tanya AI) or `agent:<id>` (the agent registry, AI-29). */
const PURPOSE = /^(ask|agent:[a-z0-9-]{1,64})$/;

export type Refusal = 'SWITCHED_OFF' | 'NO_CAP' | 'CAPPED';

export type Decision =
  | { ok: true; usedPercent: number; warn: boolean }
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

function assertPurpose(purpose: string): void {
  if (!PURPOSE.test(purpose)) throw new Error(`not an LLM purpose: ${JSON.stringify(purpose)}`);
}

/**
 * True when `all` or this purpose's own switch is engaged. A read that fails throws, and a
 * caller that cannot tell must treat that as switched off.
 */
export async function isSwitchedOff(db: PrismaClient, purpose: string): Promise<boolean> {
  assertPurpose(purpose);
  const engaged = await db.killSwitch.count({
    where: { scope: { in: ['all', purpose] }, engaged: true },
  });
  return engaged > 0;
}

export async function setKillSwitch(
  db: PrismaClient,
  change: { scope: string; engaged: boolean; reason: string; changedBy: string },
): Promise<void> {
  if (change.scope !== 'all') assertPurpose(change.scope);
  if (!change.reason.trim()) throw new Error('a kill switch change needs a reason');
  const data = {
    engaged: change.engaged,
    reason: change.reason.trim(),
    changedBy: change.changedBy,
    changedAt: new Date(),
  };
  await db.killSwitch.upsert({ where: { scope: change.scope }, create: { scope: change.scope, ...data }, update: data });
}

/**
 * Reserves `estimateMicroIdr` of this month's cap for one call. Refused while switched off,
 * with no cap set, or when the reservation would go past the cap. Reservations of one scope
 * take turns under a transaction lock: the sum and the insert must not interleave, or two
 * calls could each find room for one.
 */
export type Reservation =
  | { ok: true; id: string; usedPercent: number; warn: boolean }
  | { ok: false; refusal: Refusal };

export async function reserveLlmSpend(
  db: PrismaClient,
  request: { purpose: string; estimateMicroIdr: bigint; now?: Date },
): Promise<Reservation> {
  assertPurpose(request.purpose);
  // A zero estimate would let any number of calls through a full cap.
  if (request.estimateMicroIdr <= 0n) throw new Error('an LLM call needs a positive estimate');
  const month = wibMonth(request.now ?? new Date());
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`llm_spend:${LLM_SCOPE}`}))`;
    const switches = await tx.killSwitch.count({
      where: { scope: { in: ['all', request.purpose] }, engaged: true },
    });
    const cap = await tx.spendCap.findUnique({ where: { scope: LLM_SCOPE } });
    const settled = await tx.llmSpend.aggregate({
      _sum: { actualMicroIdr: true },
      where: { scope: LLM_SCOPE, month, status: 'SETTLED' },
    });
    const reserved = await tx.llmSpend.aggregate({
      _sum: { reservedMicroIdr: true },
      where: { scope: LLM_SCOPE, month, status: 'RESERVED' },
    });
    const decision = decideSpend({
      switchedOff: switches > 0,
      capMicroIdr: cap?.monthlyCapMicroIdr ?? null,
      spentMicroIdr: (settled._sum.actualMicroIdr ?? 0n) + (reserved._sum.reservedMicroIdr ?? 0n),
      estimateMicroIdr: request.estimateMicroIdr,
      warnAtPercent: cap?.warnAtPercent ?? 80,
    });
    if (!decision.ok) return decision;
    const row = await tx.llmSpend.create({
      data: { scope: LLM_SCOPE, purpose: request.purpose, month, reservedMicroIdr: request.estimateMicroIdr },
    });
    return { ok: true, id: row.id, usedPercent: decision.usedPercent, warn: decision.warn };
  });
}

/** Records what the call actually cost. False when the reservation was already closed. */
export async function settleLlmSpend(db: PrismaClient, id: string, actualMicroIdr: bigint): Promise<boolean> {
  if (actualMicroIdr < 0n) throw new Error('a cost cannot be negative');
  const { count } = await db.llmSpend.updateMany({
    where: { id, status: 'RESERVED' },
    data: { status: 'SETTLED', actualMicroIdr, settledAt: new Date() },
  });
  return count === 1;
}

/** Gives the reservation back when the call never happened. False when already closed. */
export async function releaseLlmSpend(db: PrismaClient, id: string): Promise<boolean> {
  const { count } = await db.llmSpend.updateMany({
    where: { id, status: 'RESERVED' },
    data: { status: 'RELEASED', settledAt: new Date() },
  });
  return count === 1;
}
