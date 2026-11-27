// AI-30: the changes a person makes to the competitor register. Each takes the access hydromart-digital
// just gave, refuses what competitors/rules.ts refuses, and answers `{ok:true,done}|{ok:false,error}`
// with a code of competitors/labels.ts. The database holds the same shapes (CHECKs, the unique key).
import type { PrismaClient } from '@/generated/prisma/client';
import type { Who } from '@/lib/agents/control';
import type { TeamAccess } from '@/lib/agents/rules';
import { logWork } from '@/lib/agents/spend';
import { wibDate } from '@/lib/read/format';

import { REASON_LABEL, type CompetitorDone, type CompetitorError } from './labels';
import { competitorProblem, mayDeleteSighting, mayWriteCompetitor, nameKey, sightingProblem, type CompetitorInput, type SightingInput } from './rules';

export type CompetitorResult = { ok: true; done: CompetitorDone } | { ok: false; error: CompetitorError };
const fail = (error: CompetitorError): CompetitorResult => ({ ok: false, error });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function addCompetitor(db: PrismaClient, who: Who, access: TeamAccess, input: CompetitorInput): Promise<CompetitorResult> {
  if (!mayWriteCompetitor(access)) return fail('NOT_ALLOWED');
  const problem = competitorProblem(input);
  if (problem) return fail(problem);
  const key = nameKey(input.name);
  if (await db.competitor.findUnique({ where: { nameKey_kecamatanCode: { nameKey: key, kecamatanCode: input.kecamatanCode } }, select: { id: true } })) return fail('DUPLICATE');
  try {
    await db.competitor.create({ data: { ...input, name: input.name.trim(), nameKey: key, kind: input.kind as never, source: input.source as never, createdBy: who.sub } });
  } catch (error) {
    if ((error as { code?: string }).code === 'P2002') return fail('DUPLICATE'); // two people at once: the unique key decides
    throw error;
  }
  return { ok: true, done: 'ADDED' };
}

export async function addSighting(db: PrismaClient, who: Who, access: TeamAccess, competitorId: string, input: SightingInput, now: Date = new Date()): Promise<CompetitorResult> {
  if (!mayWriteCompetitor(access)) return fail('NOT_ALLOWED');
  const problem = sightingProblem(input, wibDate(now));
  if (problem) return fail(problem);
  if (!UUID.test(competitorId) || !(await db.competitor.findUnique({ where: { id: competitorId }, select: { id: true } }))) return fail('NO_COMPETITOR');
  await db.competitorSighting.create({ data: { ...input, product: input.product as never, competitorId, enteredBy: who.sub } });
  return { ok: true, done: 'SIGHTED' };
}

export async function deleteSighting(db: PrismaClient, access: TeamAccess, id: string): Promise<CompetitorResult> {
  if (!mayDeleteSighting(access)) return fail('NOT_ALLOWED');
  if (!UUID.test(id)) return fail('NO_SIGHTING');
  const { count } = await db.competitorSighting.deleteMany({ where: { id } });
  return count === 1 ? { ok: true, done: 'DELETED' } : fail('NO_SIGHTING');
}

/**
 * Manager only: take a competitor out of the register. `deactivate` keeps it and its sightings (the
 * retention deletes them later); `erase` deletes it with every sighting (an erasure request). The work
 * log keeps ids and a coded reason, never a name.
 */
export async function leaveRegister(db: PrismaClient, access: TeamAccess, mode: 'deactivate' | 'erase', id: string, reason: string, now: Date = new Date()): Promise<CompetitorResult> {
  if (!mayDeleteSighting(access)) return fail('NOT_ALLOWED');
  if (!UUID.test(id)) return fail('NO_COMPETITOR');
  if (!Object.hasOwn(REASON_LABEL, reason)) return fail('BAD_REASON');
  return db.$transaction(async (tx) => {
    const { count } = mode === 'erase' ? await tx.competitor.deleteMany({ where: { id } }) : await tx.competitor.updateMany({ where: { id, active: true }, data: { active: false } });
    if (count !== 1) return fail('NO_COMPETITOR');
    await logWork(tx, { agentId: 'riset-pasar', kind: mode === 'erase' ? 'COMPETITOR_ERASED' : 'COMPETITOR_DEACTIVATED', summary: `competitor=${id} reason=${reason}`, outcome: 'DONE', at: now });
    return { ok: true, done: mode === 'erase' ? 'ERASED' : 'DEACTIVATED' } as const;
  });
}
