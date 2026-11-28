// AI-30: the changes a person makes to the claims registry. Each takes the access hydromart-digital
// just gave, refuses what claims/rules.ts refuses, and answers `{ok:true,done}|{ok:false,error}` with
// a code of claims/labels.ts. The person is the session's. The database holds the same rules (CHECKs
// and the claim_locked trigger), so a writer that skips this file still cannot break them.
import type { PrismaClient } from '@/generated/prisma/client';
import type { Who } from '@/lib/agents/control';
import type { TeamAccess } from '@/lib/agents/rules';
import { logWork } from '@/lib/agents/spend';

import type { ClaimDone, ClaimError } from './labels';
import { claimProblem, claimVersion, mayDecideClaim, mayWriteClaim, type ClaimInput } from './rules';

export type ClaimResult = { ok: true; done: ClaimDone; id: string } | { ok: false; error: ClaimError };
const fail = (error: ClaimError): ClaimResult => ({ ok: false, error });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const AGENT = 'konten';

const data = (c: ClaimInput) => ({
  text: c.text,
  category: c.category as never,
  sourceKind: c.sourceKind as never,
  sourceRef: c.sourceRef,
  sourceSha256: c.sourceSha256,
  validFrom: c.validFrom,
  validTo: c.validTo,
});

/** A new claim, a draft. */
export async function createClaim(db: PrismaClient, who: Who, access: TeamAccess, input: ClaimInput): Promise<ClaimResult> {
  if (!mayWriteClaim(access)) return fail('NOT_ALLOWED');
  const problem = claimProblem(input);
  if (problem) return fail(problem);
  const claim = await db.$transaction(async (tx) => {
    const row = await tx.claim.create({ data: { ...data(input), createdBy: who.sub, lastEditedBy: who.sub } });
    await tx.claimEvent.create({ data: { claimId: row.id, kind: 'CREATED', by: who.sub } });
    return row;
  });
  return { ok: true, done: 'CREATED', id: claim.id };
}

/** A draft is edited in place, by anyone who may write claims; an approved or withdrawn claim never. */
export async function updateClaim(db: PrismaClient, who: Who, access: TeamAccess, id: string, input: ClaimInput): Promise<ClaimResult> {
  if (!mayWriteClaim(access)) return fail('NOT_ALLOWED');
  const problem = claimProblem(input);
  if (problem) return fail(problem);
  if (!UUID.test(id)) return fail('NO_CLAIM');
  const { count } = await db.claim.updateMany({ where: { id, status: 'DRAFT' }, data: { ...data(input), submittedAt: null, lastEditedBy: who.sub } });
  return count === 1 ? { ok: true, done: 'SAVED', id } : fail('WRONG_STATE');
}

/** "Ajukan": only a submitted draft enters the approval inbox. */
export async function submitClaim(db: PrismaClient, who: Who, access: TeamAccess, id: string, now: Date = new Date()): Promise<ClaimResult> {
  if (!mayWriteClaim(access)) return fail('NOT_ALLOWED');
  if (!UUID.test(id)) return fail('NO_CLAIM');
  return db.$transaction(async (tx) => {
    const { count } = await tx.claim.updateMany({ where: { id, status: 'DRAFT', submittedAt: null }, data: { submittedAt: now } });
    if (count !== 1) return fail('WRONG_STATE');
    await tx.claimEvent.create({ data: { claimId: id, kind: 'SUBMITTED', by: who.sub } });
    return { ok: true, done: 'SUBMITTED', id } as const;
  });
}

/** Approving locks the row, so two approvers (or an approver and a withdrawal) cannot both act. */
export async function approveClaim(db: PrismaClient, who: Who, access: TeamAccess, id: string, version: string, now: Date = new Date()): Promise<ClaimResult> {
  if (!mayDecideClaim(access)) return fail('NOT_ALLOWED');
  if (!UUID.test(id)) return fail('NO_CLAIM');
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM claims WHERE id = ${id}::uuid FOR UPDATE`;
    const claim = await tx.claim.findUnique({ where: { id } });
    if (!claim) return fail('NO_CLAIM');
    if (claim.status !== 'DRAFT' || claim.submittedAt === null) return fail('WRONG_STATE');
    if (claimVersion(claim) !== version) return fail('STALE');
    if (claim.createdBy === who.sub || claim.lastEditedBy === who.sub) return fail('SAME_PERSON');
    // The text is checked again: the registry's rules may have grown since it was written.
    const problem = claimProblem({ ...claim, sourceKind: claim.sourceKind, category: claim.category });
    if (problem) return fail(problem);
    await tx.claim.update({ where: { id }, data: { status: 'APPROVED', approvedBy: who.sub, approvedAt: now } });
    await tx.claimEvent.create({ data: { claimId: id, kind: 'APPROVED', by: who.sub } });
    await logWork(tx, { agentId: AGENT, kind: 'CLAIM_APPROVED', summary: `claim=${id}`, outcome: 'DONE', at: now });
    return { ok: true, done: 'APPROVED', id } as const;
  });
}

/** An approved claim is withdrawn with a reason; content that cites it can no longer be approved. */
export async function withdrawClaim(db: PrismaClient, who: Who, access: TeamAccess, id: string, reasonRaw: string, now: Date = new Date()): Promise<ClaimResult> {
  if (!mayDecideClaim(access)) return fail('NOT_ALLOWED');
  if (!UUID.test(id)) return fail('NO_CLAIM');
  const reason = reasonRaw.trim();
  if (reason.length < 1 || reason.length > 300) return fail('REASON_REQUIRED');
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM claims WHERE id = ${id}::uuid FOR UPDATE`;
    const claim = await tx.claim.findUnique({ where: { id }, select: { status: true } });
    if (!claim) return fail('NO_CLAIM');
    if (claim.status !== 'APPROVED') return fail('WRONG_STATE');
    await tx.claim.update({ where: { id }, data: { status: 'WITHDRAWN', withdrawnBy: who.sub, withdrawnAt: now, withdrawReason: reason } });
    await tx.claimEvent.create({ data: { claimId: id, kind: 'WITHDRAWN', by: who.sub, note: reason } });
    // A post that cites it and was approved (not yet live) goes back to REJECTED: it needs a fresh approval without it.
    await tx.contentItem.updateMany({
      where: { status: 'APPROVED', claims: { some: { claimId: id } } },
      data: { status: 'REJECTED', decidedBy: who.sub, decidedAt: now, rejectNote: `Klaim yang dikutip ditarik: ${id.slice(0, 8)}` },
    });
    await logWork(tx, { agentId: AGENT, kind: 'CLAIM_WITHDRAWN', summary: `claim=${id}`, outcome: 'DONE', at: now });
    return { ok: true, done: 'WITHDRAWN', id } as const;
  });
}
