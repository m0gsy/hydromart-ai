// AI-30c: the changes a person makes to ad variants and to the ad gate. An ad cites approved claims only and every number in it
// comes from a cited claim: checked here on submit and again on approve, and by the trigger ad_variant_cites_approved.
// LIVE needs the gate (legal opinion + Meta account) and every cited claim cleared: checked here, and held by the trigger
// ad_variant_go_live. Nothing here publishes, pauses or pays: LIVE and ENDED only record a human act in Meta.
import type { PrismaClient } from '@/generated/prisma/client';
import type { Who } from '@/lib/agents/control';
import type { TeamAccess } from '@/lib/agents/rules';
import { logWork } from '@/lib/agents/spend';
import { breaksHouseRules } from '@/lib/agents/text';
import { newRefCode } from '@/lib/attribution/rules';
import { isDay, mayDecideClaim, mayWriteClaim } from '@/lib/claims/rules';
import { revisionNoteOk } from '@/lib/content/rules';
import { wibDate } from '@/lib/read/format';

import type { AdDone, AdError } from './labels';
import { AD_RULE_CODES, adChecks, breaksAdRules, adChecksPass, adVersion, CTAS, DESTINATIONS, destinationUsable, FORMATS, gateLegalOpen, gateRiskOpen, LIMITS, RISK_STATEMENT_VERSION, withBriefRule, type AdChecks } from './rules';

export type AdResult = { ok: true; done: AdDone; id: string } | { ok: false; error: AdError };
const fail = (error: AdError): AdResult => ({ ok: false, error });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const META_ID = /^[0-9]{5,30}$/;
const has = (list: readonly string[], v: string) => list.includes(v);

export type AdInput = {
  campaignId: string;
  format: string;
  headline: string;
  primaryText: string;
  description: string;
  cta: string;
  destination: string;
  metaFormId: string;
  visualBrief: string;
  planStart: string;
  planEnd: string;
  claimIds: string[];
};

export function inputProblem(i: AdInput): AdError | null {
  if (!UUID.test(i.campaignId)) return 'NO_CAMPAIGN';
  if (!isDay(i.planStart) || !isDay(i.planEnd) || i.planEnd < i.planStart) return 'BAD_DAY';
  // The video format arrives with AI-18 (an approved video item to point at); until then only an image or a carousel.
  if (!has(FORMATS, i.format) || i.format === 'VIDEO' || !has(CTAS, i.cta) || !has(DESTINATIONS, i.destination)) return 'BAD_FIELDS';
  if (i.headline.length < 1 || i.headline.length > LIMITS.headline || i.primaryText.length < 1 || i.primaryText.length > LIMITS.primaryText || i.description.length > LIMITS.description) return 'BAD_FIELDS';
  if (withBriefRule(i.visualBrief).length > LIMITS.visualBrief || breaksHouseRules(i.visualBrief)) return 'BAD_FIELDS';
  if (i.claimIds.length > LIMITS.claims || i.claimIds.some((c) => !UUID.test(c))) return 'BAD_FIELDS';
  if (i.destination === 'FORMULIR_META' ? !META_ID.test(i.metaFormId) : i.metaFormId !== '') return 'BAD_FIELDS';
  return null;
}

const loadVariant = (db: Pick<PrismaClient, 'adVariant'>, id: string) => db.adVariant.findUnique({ where: { id }, include: { claims: { include: { claim: true } } } });
type Loaded = NonNullable<Awaited<ReturnType<typeof loadVariant>>>;
export const citedOf = (v: Loaded) => v.claims.map(({ claim: c }) => ({ id: c.id, text: c.text, status: c.status, validFrom: c.validFrom, validTo: c.validTo }));
/** The automatic checks of a stored variant (the destination is read from the environment now). */
export const checksOf = (v: Loaded): AdChecks => adChecks(v, citedOf(v), destinationUsable(v.destination, v.metaFormId));

/** The first thing wrong with an ad, as the code of the screen. */
export function adProblem(c: AdChecks, cited: number): AdError | null {
  if (adChecksPass(c)) return null;
  if (!c.wording) return 'BAD_WORDING';
  if (!c.limits || !c.brief) return 'BAD_FIELDS';
  if (!c.claims) return cited === 0 ? 'NO_CLAIM' : 'CLAIM_NOT_VALID';
  if (!c.numbers) return 'STRAY_NUMBER';
  return 'BAD_DESTINATION';
}

const data = (i: AdInput) => ({
  campaignId: i.campaignId,
  format: i.format as never,
  headline: i.headline,
  primaryText: i.primaryText,
  description: i.description,
  cta: i.cta as never,
  destination: i.destination as never,
  metaFormId: i.destination === 'FORMULIR_META' ? i.metaFormId : null,
  visualBrief: withBriefRule(i.visualBrief),
  planStart: i.planStart,
  planEnd: i.planEnd,
});

/** Two variants of a campaign never carry the same words (the database holds it by a unique index too). */
// A row asked to be revised (REVISI) is closed history: its next version starts with the same words, so it does not count.
export const duplicate = (db: Pick<PrismaClient, 'adVariant'>, i: AdInput, exceptId?: string) =>
  db.adVariant.findFirst({ where: { campaignId: i.campaignId, headline: i.headline, primaryText: i.primaryText, status: { not: 'REVISI' }, ...(exceptId ? { id: { not: exceptId } } : {}) }, select: { id: true } });

/** A new variant written by a person, a draft. */
export async function createVariant(db: PrismaClient, who: Who, access: TeamAccess, input: AdInput): Promise<AdResult> {
  if (!mayWriteClaim(access)) return fail('NOT_ALLOWED');
  const problem = inputProblem(input);
  if (problem) return fail(problem);
  if (!(await db.adCampaign.findUnique({ where: { id: input.campaignId }, select: { id: true } }))) return fail('NO_CAMPAIGN');
  if (await duplicate(db, input)) return fail('DUPLICATE');
  if ((await db.adVariant.count({ where: { campaignId: input.campaignId } })) >= LIMITS.perCampaign) return fail('TOO_MANY');
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const row = await db.adVariant.create({
        data: { ...data(input), code: `a-${newRefCode()}`, author: 'PERSON', createdBy: who.sub, lastEditedBy: who.sub, claims: { create: [...new Set(input.claimIds)].map((claimId) => ({ claimId })) } },
      });
      return { ok: true, done: 'CREATED', id: row.id };
    } catch (e) {
      // A clash on the code (31^6 codes) tries a new one; a clash on the words is the duplicate rule.
      if ((e as { code?: string }).code !== 'P2002') throw e;
      if (await duplicate(db, input)) return fail('DUPLICATE');
    }
  }
  throw new Error('no free ad variant code after 5 tries');
}

/** A draft or a rejected variant is edited in place; anything submitted keeps its words. */
export async function updateVariant(db: PrismaClient, who: Who, access: TeamAccess, id: string, input: AdInput): Promise<AdResult> {
  if (!mayWriteClaim(access)) return fail('NOT_ALLOWED');
  if (!UUID.test(id)) return fail('NO_VARIANT');
  const problem = inputProblem(input);
  if (problem) return fail(problem);
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM ad_variants WHERE id = ${id}::uuid FOR UPDATE`;
    const v = await tx.adVariant.findUnique({ where: { id }, select: { status: true, campaignId: true } });
    if (!v) return fail('NO_VARIANT');
    if (v.status !== 'DRAFT' && v.status !== 'REJECTED') return fail('WRONG_STATE');
    // The campaign of a variant never changes (its code and the links already carry it).
    if (v.campaignId !== input.campaignId) return fail('BAD_FIELDS');
    if (await duplicate(tx, input, id)) return fail('DUPLICATE');
    await tx.adVariant.update({ where: { id }, data: { ...data(input), lastEditedBy: who.sub } });
    await tx.adVariantClaim.deleteMany({ where: { variantId: id } });
    await tx.adVariantClaim.createMany({ data: [...new Set(input.claimIds)].map((claimId) => ({ variantId: id, claimId })) });
    return { ok: true, done: 'SAVED', id } as const;
  });
}

/** "Ajukan": the checks run, then the variant is PENDING and appears in the inbox. */
export async function submitVariant(db: PrismaClient, who: Who, access: TeamAccess, id: string, now: Date = new Date()): Promise<AdResult> {
  if (!mayWriteClaim(access)) return fail('NOT_ALLOWED');
  if (!UUID.test(id)) return fail('NO_VARIANT');
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM ad_variants WHERE id = ${id}::uuid FOR UPDATE`;
    const v = await loadVariant(tx, id);
    if (!v) return fail('NO_VARIANT');
    if (v.status !== 'DRAFT' && v.status !== 'REJECTED') return fail('WRONG_STATE');
    const problem = adProblem(checksOf(v), v.claims.length);
    if (problem) return fail(problem);
    await tx.adVariant.update({ where: { id }, data: { status: 'PENDING', submittedAt: now, submittedBy: who.sub, decidedBy: null, decidedAt: null, rejectNote: null } });
    return { ok: true, done: 'SUBMITTED', id } as const;
  });
}

/**
 * The weekly writer's "Ajukan": an agent draft no person has edited, checked as above, becomes PENDING with no submitter
 * (submittedBy NULL means the agent). False leaves it as it is. Approving stays with a person (decideVariant).
 */
export async function submitByAgent(db: PrismaClient, id: string, now: Date): Promise<boolean> {
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM ad_variants WHERE id = ${id}::uuid FOR UPDATE`;
    const v = await loadVariant(tx, id);
    if (!v || v.status !== 'DRAFT' || v.author === 'PERSON' || v.lastEditedBy !== null || adProblem(checksOf(v), v.claims.length)) return false;
    await tx.adVariant.update({ where: { id }, data: { status: 'PENDING', submittedAt: now } });
    return true;
  });
}

/** Approve or reject: aiTeamManage only, never the writer, the submitter or the last editor. Approving checks everything again. */
export async function decideVariant(db: PrismaClient, who: Who, access: TeamAccess, id: string, decision: 'APPROVED' | 'REJECTED', noteRaw: string, version: string, now: Date = new Date()): Promise<AdResult> {
  if (!mayDecideClaim(access)) return fail('NOT_ALLOWED');
  if (!UUID.test(id)) return fail('NO_VARIANT');
  const note = noteRaw.trim();
  if (decision === 'REJECTED' && (note.length < 1 || note.length > 300)) return fail('NOTE_REQUIRED');
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM ad_variants WHERE id = ${id}::uuid FOR UPDATE`;
    const v = await loadVariant(tx, id);
    if (!v) return fail('NO_VARIANT');
    if (v.status !== 'PENDING') return fail('WRONG_STATE');
    if (decision === 'APPROVED') {
      if ([v.createdBy, v.submittedBy, v.lastEditedBy].includes(who.sub)) return fail('SAME_PERSON');
      if (adVersion(v, citedOf(v)) !== version) return fail('STALE');
      const problem = adProblem(checksOf(v), v.claims.length);
      if (problem) return fail(problem);
    }
    await tx.adVariant.update({ where: { id }, data: { status: decision, decidedBy: who.sub, decidedAt: now, rejectNote: decision === 'REJECTED' ? note : null } });
    await logWork(tx, { agentId: 'iklan', kind: decision === 'APPROVED' ? 'AD_APPROVED' : 'AD_REJECTED', summary: `variant=${id}`, outcome: 'DONE', at: now });
    return { ok: true, done: decision, id } as const;
  });
}

/** AK-7a "Minta revisi": as for a post. A PENDING variant is closed as REVISI with the note and the rule that failed. */
export async function requestVariantRevision(db: PrismaClient, who: Who, access: TeamAccess, id: string, noteRaw: string, ruleRaw: string, now: Date = new Date()): Promise<AdResult> {
  if (!mayDecideClaim(access)) return fail('NOT_ALLOWED');
  if (!UUID.test(id)) return fail('NO_VARIANT');
  const note = noteRaw.trim();
  const rule = ruleRaw.trim();
  if (!revisionNoteOk(note, breaksAdRules)) return fail('REVISION_NOTE');
  if (rule && !has(AD_RULE_CODES, rule)) return fail('BAD_RULE');
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM ad_variants WHERE id = ${id}::uuid FOR UPDATE`;
    const v = await tx.adVariant.findUnique({ where: { id }, select: { status: true, createdBy: true, submittedBy: true, lastEditedBy: true } });
    if (!v) return fail('NO_VARIANT');
    if (v.status !== 'PENDING') return fail('WRONG_STATE');
    if ([v.createdBy, v.submittedBy, v.lastEditedBy].includes(who.sub)) return fail('SAME_PERSON');
    await tx.adVariant.update({ where: { id }, data: { status: 'REVISI', decidedBy: who.sub, decidedAt: now, revisionNote: note, rejectRule: rule || null, rejectNote: null } });
    await logWork(tx, { agentId: 'iklan', kind: 'AD_REVISION', summary: `variant=${id}`, outcome: 'DONE', at: now });
    return { ok: true, done: 'REVISION', id } as const;
  });
}

/** AK-7a "Buat versi berikutnya": a REVISI variant is copied into a new DRAFT (version + 1, same campaign, a new code) that points back at it. */
export async function createNextVariantVersion(db: PrismaClient, who: Who, access: TeamAccess, id: string): Promise<AdResult> {
  if (!mayWriteClaim(access)) return fail('NOT_ALLOWED');
  if (!UUID.test(id)) return fail('NO_VARIANT');
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      return await db.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM ad_variants WHERE id = ${id}::uuid FOR UPDATE`;
        const old = await loadVariant(tx, id);
        if (!old) return fail('NO_VARIANT');
        if (old.status !== 'REVISI') return fail('WRONG_STATE');
        if (await tx.adVariant.findUnique({ where: { previousVersionId: id }, select: { id: true } })) return fail('HAS_NEXT');
        if ((await tx.adVariant.count({ where: { campaignId: old.campaignId } })) >= LIMITS.perCampaign) return fail('TOO_MANY');
        // The same words may already sit in a live variant of the campaign (REVISI rows do not count): then v2 is a duplicate.
        if (await duplicate(tx, { campaignId: old.campaignId, headline: old.headline, primaryText: old.primaryText } as AdInput)) return fail('DUPLICATE');
        const row = await tx.adVariant.create({
          data: {
            campaignId: old.campaignId,
            code: `a-${newRefCode()}`,
            format: old.format,
            headline: old.headline,
            primaryText: old.primaryText,
            description: old.description,
            cta: old.cta,
            destination: old.destination,
            metaFormId: old.metaFormId,
            videoContentId: old.videoContentId,
            visualBrief: old.visualBrief,
            planStart: old.planStart,
            planEnd: old.planEnd,
            author: 'PERSON',
            createdBy: who.sub,
            lastEditedBy: who.sub,
            version: old.version + 1,
            previousVersionId: id,
            claims: { create: old.claims.map(({ claimId }) => ({ claimId })) },
          },
        });
        return { ok: true, done: 'NEXT_VERSION', id: row.id } as const;
      });
    } catch (e) {
      // A clash on the code (31^6 codes) tries a new one; a clash on the words (a race with another writer) is the duplicate rule.
      if ((e as { code?: string }).code !== 'P2002') throw e;
      const old = await db.adVariant.findUnique({ where: { id }, select: { campaignId: true, headline: true, primaryText: true } });
      if (old && (await duplicate(db, { campaignId: old.campaignId, headline: old.headline, primaryText: old.primaryText } as AdInput))) return fail('DUPLICATE');
    }
  }
  throw new Error('no free ad variant code after 5 tries');
}

/** What the gate says on a day: the Meta account entered, and the legal half open (an unexpired opinion, or the owner's risk accepted under the current version). */
export async function gateOpen(db: Pick<PrismaClient, 'adGate'>, day: string): Promise<boolean> {
  const g = await db.adGate.findUnique({ where: { id: 1 }, include: { legalReview: { select: { validUntil: true } } } });
  return !!g && g.metaAccountRef !== null && gateLegalOpen(g, g.legalReview?.validUntil ?? null, day);
}

/**
 * "Tandai tayang": a record that the ad runs in Meta, only from APPROVED, only with the gate open, and only when every cited
 * claim is approved, valid and cleared for ads on that day: by a lawyer, or by the owner's accepted risk (the database holds all of it again).
 */
export async function markLive(db: PrismaClient, who: Who, access: TeamAccess, id: string, day: string, metaAdIdRaw: string, now: Date = new Date()): Promise<AdResult> {
  if (!mayWriteClaim(access)) return fail('NOT_ALLOWED');
  if (!UUID.test(id)) return fail('NO_VARIANT');
  if (!isDay(day) || day !== wibDate(now)) return fail('BAD_DAY');
  const metaAdId = metaAdIdRaw.trim();
  if (metaAdId && !META_ID.test(metaAdId)) return fail('BAD_META_ID');
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM ad_variants WHERE id = ${id}::uuid FOR UPDATE`;
    const v = await loadVariant(tx, id);
    if (!v) return fail('NO_VARIANT');
    if (v.status !== 'APPROVED') return fail('WRONG_STATE');
    const g = await tx.adGate.findUnique({ where: { id: 1 }, include: { legalReview: { select: { validUntil: true } } } });
    if (!g || g.metaAccountRef === null || !gateLegalOpen(g, g.legalReview?.validUntil ?? null, wibDate(now))) return fail('GATE_CLOSED');
    // Whoever opened the legal half of the gate does not also mark an ad live (the database holds it too).
    const risk = gateRiskOpen(g);
    if (who.sub === g.legalConfirmedBy || (risk && who.sub === g.riskAcceptedBy)) return fail('GATE_PERSON');
    if (!destinationUsable(v.destination, v.metaFormId)) return fail('BAD_DESTINATION');
    if (!citedOf(v).every((c) => c.status === 'APPROVED' && c.validFrom <= day && (c.validTo === null || day <= c.validTo))) return fail('CLAIM_NOT_VALID');
    const ids = v.claims.map(({ claim }) => claim.id);
    const cleared = await tx.$queryRaw<{ ok: boolean }[]>`SELECT claim_ad_cleared(c.id, ${day}, ${risk}) AS ok FROM claims c WHERE c.id = ANY(${ids}::uuid[])`;
    if (cleared.length !== ids.length || cleared.some((c) => !c.ok)) return fail('NOT_CLEARED');
    await tx.adVariant.update({ where: { id }, data: { status: 'LIVE', liveOn: day, liveBy: who.sub, metaAdId: metaAdId || null } });
    await logWork(tx, { agentId: 'iklan', kind: 'AD_LIVE', summary: `variant=${id}`, outcome: 'DONE', at: now });
    return { ok: true, done: 'LIVE', id } as const;
  });
}

/** "Tandai selesai": the ad was stopped in Meta (or cancelled before it ran). From APPROVED or LIVE. */
export async function markEnded(db: PrismaClient, who: Who, access: TeamAccess, id: string, day: string, now: Date = new Date()): Promise<AdResult> {
  if (!mayWriteClaim(access)) return fail('NOT_ALLOWED');
  if (!UUID.test(id)) return fail('NO_VARIANT');
  if (!isDay(day) || day > wibDate(now)) return fail('BAD_DAY');
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM ad_variants WHERE id = ${id}::uuid FOR UPDATE`;
    const v = await tx.adVariant.findUnique({ where: { id }, select: { status: true, liveOn: true } });
    if (!v) return fail('NO_VARIANT');
    if (v.status !== 'APPROVED' && v.status !== 'LIVE') return fail('WRONG_STATE');
    if (v.liveOn && day < v.liveOn) return fail('BAD_DAY');
    await tx.adVariant.update({ where: { id }, data: { status: 'ENDED', endedOn: day, endedBy: who.sub } });
    return { ok: true, done: 'ENDED', id } as const;
  });
}

export type GateInput =
  | { kind: 'LEGAL_SET'; reviewId: string }
  | { kind: 'LEGAL_CLEARED' }
  | { kind: 'META_SET'; accountRef: string; verifiedOn: string }
  | { kind: 'META_CLEARED' }
  | { kind: 'RISK_ACCEPTED'; agreed: boolean }
  | { kind: 'RISK_REVOKED' };

/** The gate is written by whoever holds aiTeamManage (Direksi, SUPER_ADMIN), two different people for its two halves; the trigger on ad_gate writes the append-only history. */
export async function saveGate(db: PrismaClient, who: Who, access: TeamAccess, input: GateInput, now: Date = new Date()): Promise<AdResult> {
  if (!mayDecideClaim(access)) return fail('NOT_ALLOWED');
  // The owner's risk is recorded and revoked by a SUPER_ADMIN session only (the role the access was just re-read for), not by every manager.
  const risk = input.kind === 'RISK_ACCEPTED' || input.kind === 'RISK_REVOKED';
  if (risk && access.role !== 'SUPER_ADMIN') return fail('NOT_ALLOWED');
  if (input.kind === 'RISK_ACCEPTED' && input.agreed !== true) return fail('RISK_AGREE');
  return db.$transaction(async (tx) => {
    // The history row is written by the trigger on ad_gate; this names who cleared (a set names its own confirmer).
    await tx.$queryRaw`SELECT set_config('app.actor', ${who.sub}, true)`;
    // The gate row is locked, so two owners recording at once cannot both pass the checks below.
    await tx.$queryRaw`SELECT id FROM ad_gate WHERE id = 1 FOR UPDATE`;
    const g = await tx.adGate.findUnique({ where: { id: 1 }, select: { legalConfirmedBy: true, metaConfirmedBy: true, riskAcceptedBy: true, riskStatementVersion: true } });
    // Two people: the one who confirmed the opinion is not the one who enters the Meta account, and the other way round.
    // The risk accepted by the owner stands in for the opinion, so its acceptor is held apart from the Meta account's confirmer the same way.
    const acceptor = g && gateRiskOpen(g) ? g.riskAcceptedBy : null;
    if ((input.kind === 'LEGAL_SET' && g?.metaConfirmedBy === who.sub) || (input.kind === 'META_SET' && (g?.legalConfirmedBy === who.sub || acceptor === who.sub)) || (input.kind === 'RISK_ACCEPTED' && g?.metaConfirmedBy === who.sub)) return fail('GATE_PERSON');
    // Already accepted under the current statement: revoke first, so the acceptor on record is never replaced without a trace.
    if (input.kind === 'RISK_ACCEPTED' && acceptor !== null) return fail('RISK_ALREADY');
    if (input.kind === 'LEGAL_SET') {
      if (!UUID.test(input.reviewId)) return fail('NO_REVIEW');
      const review = await tx.legalReview.findUnique({ where: { id: input.reviewId }, select: { validUntil: true } });
      if (!review) return fail('NO_REVIEW');
      if (review.validUntil !== null && review.validUntil < wibDate(now)) return fail('REVIEW_EXPIRED');
      await tx.adGate.update({ where: { id: 1 }, data: { legalReviewId: input.reviewId, legalConfirmedBy: who.sub, legalConfirmedAt: now } });
    } else if (input.kind === 'LEGAL_CLEARED') {
      await tx.adGate.update({ where: { id: 1 }, data: { legalReviewId: null, legalConfirmedBy: null, legalConfirmedAt: null } });
    } else if (input.kind === 'META_SET') {
      if (!META_ID.test(input.accountRef) || !isDay(input.verifiedOn) || input.verifiedOn > wibDate(now)) return fail('BAD_ACCOUNT');
      await tx.adGate.update({ where: { id: 1 }, data: { metaAccountRef: input.accountRef, metaVerifiedOn: input.verifiedOn, metaConfirmedBy: who.sub, metaConfirmedAt: now } });
    } else if (input.kind === 'RISK_ACCEPTED') {
      await tx.adGate.update({ where: { id: 1 }, data: { riskAcceptedBy: who.sub, riskAcceptedAt: now, riskStatementVersion: RISK_STATEMENT_VERSION } });
    } else if (input.kind === 'RISK_REVOKED') {
      await tx.adGate.update({ where: { id: 1 }, data: { riskAcceptedBy: null, riskAcceptedAt: null, riskStatementVersion: null } });
    } else {
      await tx.adGate.update({ where: { id: 1 }, data: { metaAccountRef: null, metaVerifiedOn: null, metaConfirmedBy: null, metaConfirmedAt: null } });
    }
    return { ok: true, done: 'GATE_SAVED', id: '1' } as const;
  });
}
