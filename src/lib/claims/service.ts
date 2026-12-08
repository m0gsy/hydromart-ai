// AI-30: the changes a person makes to the claims registry. Each takes the access hydromart-digital
// just gave, refuses what claims/rules.ts refuses, and answers `{ok:true,done}|{ok:false,error}` with
// a code of claims/labels.ts. The person is the session's. The database holds the same rules (CHECKs
// and the claim_locked trigger), so a writer that skips this file still cannot break them.
import type { PrismaClient } from '@/generated/prisma/client';
import type { Who } from '@/lib/agents/control';
import type { TeamAccess } from '@/lib/agents/rules';
import { logWork } from '@/lib/agents/spend';
import { addDays, wibDate } from '@/lib/read/format';

import type { ClaimDone, ClaimError } from './labels';
import { legalOf } from './read';
import { claimProblem, claimVersion, isDay, mayDecideClaim, mayWriteClaim, siteRiskCurrent, siteRiskEligible, SITE_RISK_VERSION, type ClaimInput } from './rules';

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
  figureKey: c.figureKey ?? null,
  prospectusVersionId: c.prospectusVersionId ?? null,
  replacesId: c.replacesId ?? null,
});

/** The version and the claim a draft points at must exist (a replacement only an approved claim). */
async function pointsAtReal(db: Pick<PrismaClient, 'claim' | 'prospectusVersion'>, c: ClaimInput): Promise<ClaimError | null> {
  if (c.prospectusVersionId && (!UUID.test(c.prospectusVersionId) || !(await db.prospectusVersion.findUnique({ where: { id: c.prospectusVersionId }, select: { id: true } })))) return 'NO_VERSION';
  if (c.replacesId) {
    const old = UUID.test(c.replacesId) ? await db.claim.findUnique({ where: { id: c.replacesId }, select: { status: true } }) : null;
    if (!old) return 'NO_CLAIM';
    if (old.status !== 'APPROVED') return 'WRONG_STATE';
  }
  return null;
}

/** A new claim, a draft. */
export async function createClaim(db: PrismaClient, who: Who, access: TeamAccess, input: ClaimInput): Promise<ClaimResult> {
  if (!mayWriteClaim(access)) return fail('NOT_ALLOWED');
  const problem = claimProblem(input);
  if (problem) return fail(problem);
  const missing = await pointsAtReal(db, input);
  if (missing) return fail(missing);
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
  const missing = await pointsAtReal(db, input);
  if (missing) return fail(missing);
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
    // The claim and the one it replaces are locked together, in id order, so two approvals cannot cross.
    const pre = await tx.claim.findUnique({ where: { id }, select: { replacesId: true } });
    const ids = [id, pre?.replacesId].filter((x): x is string => !!x).sort();
    await tx.$queryRaw`SELECT id FROM claims WHERE id = ANY(${ids}::uuid[]) ORDER BY id FOR UPDATE`;
    const claim = await tx.claim.findUnique({ where: { id } });
    if (!claim) return fail('NO_CLAIM');
    if (claim.status !== 'DRAFT' || claim.submittedAt === null) return fail('WRONG_STATE');
    if (claimVersion(claim) !== version) return fail('STALE');
    if (claim.createdBy === who.sub || claim.lastEditedBy === who.sub) return fail('SAME_PERSON');
    // The text is checked again: the registry's rules may have grown since it was written.
    const problem = claimProblem({ ...claim, sourceKind: claim.sourceKind, category: claim.category });
    if (problem) return fail(problem);
    if (claim.replacesId) {
      const old = await tx.claim.findUnique({ where: { id: claim.replacesId } });
      if (!old || old.status !== 'APPROVED') return fail('WRONG_STATE');
      if (claim.validFrom <= wibDate(now)) {
        // It starts today or earlier: the old claim ends now, in the same transaction, so no day has two numbers or none.
        await retire(tx, who, old.id, 'REPLACED', `Diganti oleh ${id.slice(0, 8)}`, now);
      } else {
        // A scheduled switch-over: the old claim only gets its end day, the day before the new one starts.
        const end = addDays(claim.validFrom, -1);
        if (end < old.validFrom) return fail('BAD_DAYS');
        if (old.validTo === null || old.validTo > end) {
          await tx.claim.update({ where: { id: old.id }, data: { validTo: end } });
          await tx.claimEvent.create({ data: { claimId: old.id, kind: 'END_DAY', by: who.sub, note: `${old.validTo ?? 'tanpa batas'} -> ${end}` } });
        }
      }
      await tx.claimEvent.create({ data: { claimId: id, kind: 'REPLACED', by: who.sub, note: `Menggantikan ${old.id.slice(0, 8)}` } });
    }
    await tx.claim.update({ where: { id }, data: { status: 'APPROVED', approvedBy: who.sub, approvedAt: now } });
    await tx.claimEvent.create({ data: { claimId: id, kind: 'APPROVED', by: who.sub } });
    await logWork(tx, { agentId: AGENT, kind: 'CLAIM_APPROVED', summary: `claim=${id}`, outcome: 'DONE', at: now });
    return { ok: true, done: claim.replacesId ? 'REPLACED' : 'APPROVED', id } as const;
  });
}

type Tx = Parameters<Parameters<PrismaClient['$transaction']>[0]>[0];

/** Ends an approved claim (the row is already locked): withdrawn, with the event `kind`; a post that cites it falls back. */
async function retire(tx: Tx, who: Who, id: string, kind: 'WITHDRAWN' | 'REPLACED', reason: string, now: Date): Promise<void> {
  await tx.claim.update({ where: { id }, data: { status: 'WITHDRAWN', withdrawnBy: who.sub, withdrawnAt: now, withdrawReason: reason } });
  await tx.claimEvent.create({ data: { claimId: id, kind, by: who.sub, note: reason } });
  // A post that cites it and was approved (not yet live) goes back to REJECTED: it needs a fresh approval without it.
  await tx.contentItem.updateMany({
    where: { status: 'APPROVED', claims: { some: { claimId: id } } },
    data: { status: 'REJECTED', decidedBy: who.sub, decidedAt: now, rejectNote: `Klaim yang dikutip ditarik: ${id.slice(0, 8)}` },
  });
  await logWork(tx, { agentId: AGENT, kind: 'CLAIM_WITHDRAWN', summary: `claim=${id}`, outcome: 'DONE', at: now });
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
    await retire(tx, who, id, 'WITHDRAWN', reason, now);
    return { ok: true, done: 'WITHDRAWN', id } as const;
  });
}

/** The end day of an approved claim moves (to schedule a switch-over, or to end it early); never before today or its start. */
export async function setEndDay(db: PrismaClient, who: Who, access: TeamAccess, id: string, day: string, now: Date = new Date()): Promise<ClaimResult> {
  if (!mayDecideClaim(access)) return fail('NOT_ALLOWED');
  if (!UUID.test(id)) return fail('NO_CLAIM');
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM claims WHERE id = ${id}::uuid FOR UPDATE`;
    const claim = await tx.claim.findUnique({ where: { id }, select: { status: true, validFrom: true, validTo: true } });
    if (!claim) return fail('NO_CLAIM');
    if (claim.status !== 'APPROVED') return fail('WRONG_STATE');
    if (claim.validTo !== null && claim.validTo < wibDate(now)) return fail('EXPIRED');
    if (!isDay(day) || day < wibDate(now) || day < claim.validFrom) return fail('BAD_DAYS');
    await tx.claim.update({ where: { id }, data: { validTo: day } });
    await tx.claimEvent.create({ data: { claimId: id, kind: 'END_DAY', by: who.sub, note: `${claim.validTo ?? 'tanpa batas'} -> ${day}` } });
    return { ok: true, done: 'END_DAY', id } as const;
  });
}

export type VersionInput = { label: string; sha256: string; issuedOn: string; note: string };

/** A new prospectus version becomes the current one; the previous current ends the day this one is issued. */
export async function registerProspectusVersion(db: PrismaClient, who: Who, access: TeamAccess, input: VersionInput): Promise<ClaimResult> {
  if (!mayDecideClaim(access)) return fail('NOT_ALLOWED');
  const v = { label: input.label.trim(), sha256: input.sha256.trim().toLowerCase(), issuedOn: input.issuedOn, note: input.note.trim() };
  if (v.label.length < 1 || v.label.length > 40 || !/^[0-9a-f]{64}$/.test(v.sha256) || !isDay(v.issuedOn) || v.note.length > 300) return fail('BAD_VERSION');
  try {
    return await db.$transaction(async (tx) => {
      if (await tx.prospectusVersion.findUnique({ where: { label: v.label }, select: { id: true } })) return fail('LABEL_TAKEN');
      const current = await tx.prospectusVersion.findFirst({ where: { supersededOn: null }, select: { id: true, issuedOn: true } });
      if (current) {
        if (v.issuedOn < current.issuedOn) return fail('BAD_DAYS');
        await tx.prospectusVersion.update({ where: { id: current.id }, data: { supersededOn: v.issuedOn } });
      }
      const row = await tx.prospectusVersion.create({ data: { ...v, createdBy: who.sub } });
      return { ok: true, done: 'VERSION_ADDED', id: row.id } as const;
    });
  } catch (e) {
    // Two registrations at once: the one-current index refuses the second.
    if ((e as { code?: string }).code === 'P2002') return fail('VERSION_BUSY');
    throw e;
  }
}

export type ReviewInput = {
  reviewerName: string;
  reviewerOrg: string;
  docRef: string;
  docSha256: string | null;
  reviewedOn: string;
  validUntil: string | null;
  scopeNote: string;
  items: { claimId: string; outcome: string; note: string }[];
};
const OUTCOMES = ['CLEARED', 'CLEARED_WITH_CHANGES', 'NOT_CLEARED'];

/** A legal opinion recorded by a manager: one review, one item per approved claim, one LEGAL event per claim. */
export async function recordLegalReview(db: PrismaClient, who: Who, access: TeamAccess, input: ReviewInput, now: Date = new Date()): Promise<ClaimResult> {
  if (!mayDecideClaim(access)) return fail('NOT_ALLOWED');
  const r = { ...input, reviewerName: input.reviewerName.trim(), reviewerOrg: input.reviewerOrg.trim(), docRef: input.docRef.trim(), scopeNote: input.scopeNote.trim() };
  const ids = r.items.map((i) => i.claimId);
  if (
    r.reviewerName.length < 1 || r.reviewerName.length > 120 || r.reviewerOrg.length > 120 || r.docRef.length < 1 || r.docRef.length > 200 ||
    r.scopeNote.length < 1 || r.scopeNote.length > 300 || (r.docSha256 !== null && !/^[0-9a-f]{64}$/.test(r.docSha256)) ||
    !isDay(r.reviewedOn) || r.reviewedOn > wibDate(now) || (r.validUntil !== null && (!isDay(r.validUntil) || r.validUntil < r.reviewedOn)) ||
    ids.length < 1 || new Set(ids).size !== ids.length || r.items.some((i) => !UUID.test(i.claimId) || !OUTCOMES.includes(i.outcome) || i.note.length > 300)
  ) return fail('BAD_REVIEW');
  return db.$transaction(async (tx) => {
    const approved = await tx.claim.count({ where: { id: { in: ids }, status: 'APPROVED' } });
    if (approved !== ids.length) return fail('WRONG_STATE');
    const review = await tx.legalReview.create({
      data: { reviewerName: r.reviewerName, reviewerOrg: r.reviewerOrg, docRef: r.docRef, docSha256: r.docSha256, reviewedOn: r.reviewedOn, validUntil: r.validUntil, scopeNote: r.scopeNote, recordedBy: who.sub },
    });
    for (const i of r.items) {
      await tx.legalReviewItem.create({ data: { reviewId: review.id, claimId: i.claimId, outcome: i.outcome as never, note: i.note } });
      await tx.claimEvent.create({ data: { claimId: i.claimId, kind: 'LEGAL', by: who.sub, note: `${review.id.slice(0, 8)} ${i.outcome}` } });
    }
    return { ok: true, done: 'REVIEWED', id: review.id } as const;
  });
}

/**
 * The owner's "risiko diterima" for the public site, per claim (SUPER_ADMIN only, the role the access was just re-read for). Only an approved,
 * still valid, legal-required KEMITRAAN or HARGA claim that is not an HQ assumption, with no legal review at all, and never by the claim's
 * approver. The database guard trigger holds the same. Nothing is written to legal_reviews.
 */
export async function acceptSiteRisk(db: PrismaClient, who: Who, access: TeamAccess, id: string, agreed: boolean, now: Date = new Date()): Promise<ClaimResult> {
  if (access.role !== 'SUPER_ADMIN' || !mayDecideClaim(access)) return fail('NOT_ALLOWED');
  if (!UUID.test(id)) return fail('NO_CLAIM');
  if (agreed !== true) return fail('RISK_AGREE');
  const day = wibDate(now);
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM claims WHERE id = ${id}::uuid FOR UPDATE`;
    const c = await tx.claim.findUnique({ where: { id }, include: { siteRisk: { where: { revokedAt: null } }, legalItems: { select: { outcome: true, review: { select: { reviewedOn: true, recordedAt: true, validUntil: true } } } } } });
    if (!c) return fail('NO_CLAIM');
    if (c.status !== 'APPROVED' || (c.validTo !== null && c.validTo < day) || !siteRiskEligible(c)) return fail('RISK_KIND');
    if (legalOf(c, day) !== 'NONE') return fail('RISK_REVIEWED');
    if (c.approvedBy === who.sub) return fail('SAME_PERSON');
    if (c.siteRisk.some((r) => siteRiskCurrent(r, c.approvedAt))) return fail('RISK_ALREADY');
    // An older statement's acceptance no longer counts but still holds the one open slot: close it first.
    await tx.claimSiteRisk.updateMany({ where: { claimId: id, revokedAt: null }, data: { revokedBy: who.sub, revokedAt: now } });
    await tx.claimSiteRisk.create({ data: { claimId: id, acceptedBy: who.sub, acceptedAt: now, statementVersion: SITE_RISK_VERSION, claimApprovedAt: c.approvedAt! } });
    return { ok: true, done: 'RISK_ACCEPTED', id } as const;
  });
}

/** Revokes the current acceptance. Only blocks new "Tayangkan": a page already LIVE stays LIVE until "Tarik". */
export async function revokeSiteRisk(db: PrismaClient, who: Who, access: TeamAccess, id: string, now: Date = new Date()): Promise<ClaimResult> {
  if (access.role !== 'SUPER_ADMIN' || !mayDecideClaim(access)) return fail('NOT_ALLOWED');
  if (!UUID.test(id)) return fail('NO_CLAIM');
  const r = await db.claimSiteRisk.updateMany({ where: { claimId: id, revokedAt: null }, data: { revokedBy: who.sub, revokedAt: now } });
  return r.count === 0 ? fail('RISK_NONE') : { ok: true, done: 'RISK_REVOKED', id };
}
