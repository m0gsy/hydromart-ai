// AI-17a: the writes of the attribution screens: referral codes, the campaign registry and the hand-typed monthly spend.
// Callers (the server actions) have already checked the person's access; the entities here are the ones that access names.
import type { CampaignObjective, CampaignStatus, CodeHolderKind, PrismaClient } from '@/generated/prisma/client';
import { withLegalEntities } from '@/lib/legal-entity-scope';
import { rescoreEntity, rescoreProspect, RESCORE_BATCH, SCORE_TX, scoreSettings } from '@/lib/crm/scoring';

import { campaignCodeError, MAX_IDR, MONTH, newRefCode } from './rules';
import { CAMPAIGN_STATUS, HOLDER_KIND, OBJECTIVE } from './labels';

export type Result = { ok: true } | { ok: false; error: string };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;
const fail = (error: string): { ok: false; error: string } => ({ ok: false, error });
const code = (e: unknown) => (e as { code?: string })?.code;
const message = (e: unknown) => String((e as { message?: string })?.message ?? '');

// ---- referral codes -----------------------------------------------------------------------

export type IssueInput = { holderKind: CodeHolderKind; holderProspectId?: string; holderLabel: string; note?: string };

/** Issues a code (ACTIVE) to a holder. The database holds the limits (2 per holder, 200 active per entity). */
export async function issueCode(db: PrismaClient, entityId: string, actor: string, input: IssueInput): Promise<Result> {
  if (!Object.hasOwn(HOLDER_KIND, input.holderKind) || !UUID.test(actor)) return fail('INVALID');
  if (input.holderProspectId !== undefined && !UUID.test(input.holderProspectId)) return fail('INVALID');
  try {
    return await withLegalEntities(db, [entityId], async (tx): Promise<Result> => {
      // The label is typed by Marketing ("Mitra Bekasi Timur"), never copied from a person's name: it outlives the prospect record when that is purged.
      const label = input.holderLabel.trim();
      if (label.length < 1 || label.length > 80 || /[0-9]{7}|@|http/i.test(label)) return fail('INVALID');
      if (input.holderProspectId && !(await tx.prospect.findUnique({ where: { id: input.holderProspectId }, select: { id: true } }))) return fail('NOT_FOUND');
      // 887 million codes: a clash is a rare event, checked rather than caught (a failed insert would abort the transaction).
      let fresh = newRefCode();
      for (let i = 0; i < 5 && (await tx.referralCode.findFirst({ where: { legalEntityId: entityId, code: fresh }, select: { id: true } })); i += 1) fresh = newRefCode();
      await tx.referralCode.create({
        data: { legalEntityId: entityId, code: fresh, holderKind: input.holderKind, holderProspectId: input.holderProspectId ?? null, holderLabel: label, issuedBy: actor, note: input.note?.trim() || null },
      });
      return { ok: true };
    });
  } catch (e) {
    return /referral code/.test(message(e)) ? fail('LIMIT') : fail('INVALID');
  }
}

/** Jeda, Aktifkan (not from RETIRED) and Cabut (final). */
export async function setCodeStatus(db: PrismaClient, entityId: string, id: string, status: 'ACTIVE' | 'PAUSED' | 'RETIRED', now = new Date()): Promise<Result> {
  if (!UUID.test(id)) return fail('INVALID');
  try {
    return await withLegalEntities(db, [entityId], async (tx) => {
      const { count } = await tx.referralCode.updateMany({
        where: { id, status: status === 'RETIRED' ? { not: 'RETIRED' } : { in: ['ACTIVE', 'PAUSED'] } },
        data: { status, retiredAt: status === 'RETIRED' ? now : null },
      });
      return count === 1 ? { ok: true } : fail('NOT_FOUND');
    });
  } catch (e) {
    return /referral code/.test(message(e)) ? fail('LIMIT') : fail('INVALID');
  }
}

/** Hapus: only a retired code (the trigger holds it too). Attributions keep their band and lose the link. */
export async function removeCode(db: PrismaClient, entityId: string, id: string): Promise<Result> {
  if (!UUID.test(id)) return fail('INVALID');
  try {
    return await withLegalEntities(db, [entityId], async (tx) => {
      const { count } = await tx.referralCode.deleteMany({ where: { id, status: 'RETIRED' } });
      return count === 1 ? { ok: true } : fail('NOT_RETIRED');
    });
  } catch {
    return fail('NOT_RETIRED');
  }
}

// ---- campaigns ----------------------------------------------------------------------------

export type CampaignInput = { code: string; name: string; objective: CampaignObjective; plannedStart?: string; plannedEnd?: string; budgetIdrPlanned?: number | null; note?: string };

/**
 * Registers a campaign, then runs matchPending(code) once: a lead that arrived under this code before it was registered
 * (band DIRECT, or AD from Lead Ads, with no campaign) is linked to it. That is the one edit a first-touch row ever gets.
 * `entityIds` are the caller's legal entities (the leads it may repair). Limit: leads of an entity the caller cannot see are not repaired here
 * (a code is registered once, brand-wide), so with several entities that repair is a one-off SQL job.
 */
export async function createCampaign(db: PrismaClient, entityIds: readonly string[], actor: string, input: CampaignInput): Promise<Result> {
  const c = input.code.trim().toLowerCase();
  const shape = campaignCodeError(c);
  if (shape) return fail(shape === 'SHAPE' ? 'CODE_SHAPE' : 'CODE_RESERVED');
  const name = input.name.trim();
  const note = input.note?.trim() || null;
  const start = input.plannedStart || null;
  const end = input.plannedEnd || null;
  const budget = input.budgetIdrPlanned ?? null;
  if (!UUID.test(actor) || !Object.hasOwn(OBJECTIVE, input.objective) || name.length < 1 || name.length > 80 || (note && note.length > 300)) return fail('INVALID');
  if ((start && !DAY.test(start)) || (end && !DAY.test(end)) || (start && end && end < start)) return fail('INVALID');
  if (budget !== null && (!Number.isInteger(budget) || budget < 0 || budget > MAX_IDR)) return fail('INVALID');
  try {
    const row = await db.adCampaign.create({ data: { code: c, name, objective: input.objective, plannedStart: start, plannedEnd: end, budgetIdrPlanned: budget, note, createdBy: actor } });
    if (entityIds.length > 0) {
      await withLegalEntities(db, entityIds, async (tx) => {
        const where = { campaignId: null, srcCode: c, sourceBand: { in: ['DIRECT' as const, 'AD' as const] } };
        const hit = await tx.leadAttribution.findMany({ where, select: { prospectId: true, legalEntityId: true } });
        await tx.leadAttribution.updateMany({ where: { ...where, prospectId: { in: hit.map((h) => h.prospectId) } }, data: { campaignId: row.id, sourceBand: 'AD' } });
        // AI-17b: a repaired lead is AD now; rescore it when AD earns points (0 by default: nothing to do).
        const at = new Date();
        for (const entity of new Set(hit.map((h) => h.legalEntityId))) {
          if ((await scoreSettings(tx, entity)).points.sumber.AD <= 0) continue;
          const ids = hit.filter((h) => h.legalEntityId === entity).map((h) => h.prospectId);
          if (ids.length > RESCORE_BATCH) await rescoreEntity(tx, entity, at);
          else for (const id of ids) await rescoreProspect(tx, id, at);
        }
      }, SCORE_TX);
    }
    return { ok: true };
  } catch (e) {
    return code(e) === 'P2002' ? fail('CODE_TAKEN') : fail('INVALID');
  }
}

export async function setCampaignStatus(db: PrismaClient, id: string, status: CampaignStatus): Promise<Result> {
  if (!UUID.test(id) || !Object.hasOwn(CAMPAIGN_STATUS, status)) return fail('INVALID');
  const { count } = await db.adCampaign.updateMany({ where: { id }, data: { status } });
  return count === 1 ? { ok: true } : fail('NOT_FOUND');
}

// ---- spend --------------------------------------------------------------------------------

/** The amount a campaign cost in a month (WIB `YYYY-MM`), in whole rupiah. Saving again replaces it; every save is also an event row. */
export async function saveSpend(db: PrismaClient, entityId: string, actor: string, input: { campaignId: string; month: string; amountIdr: number; note?: string }): Promise<Result> {
  const note = input.note?.trim() || null;
  if (!UUID.test(actor) || !UUID.test(input.campaignId) || !MONTH.test(input.month) || !Number.isInteger(input.amountIdr) || input.amountIdr < 0 || input.amountIdr > MAX_IDR || (note && note.length > 200)) return fail('INVALID');
  try {
    return await withLegalEntities(db, [entityId], async (tx) => {
      if (!(await tx.adCampaign.findUnique({ where: { id: input.campaignId }, select: { id: true } }))) return fail('NOT_FOUND');
      const key = { campaignId_legalEntityId_month: { campaignId: input.campaignId, legalEntityId: entityId, month: input.month } };
      const now = new Date();
      await tx.adSpend.upsert({
        where: key,
        create: { legalEntityId: entityId, campaignId: input.campaignId, month: input.month, amountIdr: input.amountIdr, enteredBy: actor, enteredAt: now, note },
        update: { amountIdr: input.amountIdr, enteredBy: actor, enteredAt: now, note },
      });
      await tx.adSpendEvent.create({ data: { legalEntityId: entityId, campaignId: input.campaignId, month: input.month, amountIdr: input.amountIdr, byAccount: actor, at: now } });
      return { ok: true };
    });
  } catch {
    return fail('FAILED');
  }
}
