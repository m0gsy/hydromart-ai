// AI-13d: "Buat draft depot di hydromart". The call goes out of the database transaction (never
// hold a transaction open over a network call); what hydromart answered is stored in a second one.
import { sendAlarm } from '@/lib/alarm';
import { withLegalEntities } from '@/lib/legal-entity-scope';

import { buildDraftBody, draftBlockers, sendDraft, validDepotName, type DraftSource } from './draft';
import type { Ctx, CrmError, Fail, Ok } from './service';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fail = (error: CrmError, earliestOn?: string): Fail => ({ ok: false, error, ...(earliestOn ? { earliestOn } : {}) });

/** Makes the draft depot of a WON calon mitra at hydromart and keeps its id and status here. */
export async function createDraft(
  ctx: Ctx,
  token: string,
  prospectId: string,
  proposedName: string,
  opts: { apiUrl?: string; fetchImpl?: typeof fetch; timeoutMs?: number } = {},
): Promise<Ok<{ draftId: string }> | Fail> {
  if (!UUID.test(ctx.actor) || !UUID.test(prospectId) || !validDepotName(proposedName)) return fail('INVALID');
  const at = ctx.now ?? new Date();
  const p = await withLegalEntities(ctx.db, ctx.legalEntityIds, (tx) =>
    tx.prospect.findUnique({ where: { id: prospectId }, include: { phones: true, handovers: true, checklist: true } }),
  );
  if (!p) return fail('NOT_FOUND');
  const blockers = draftBlockers(p as DraftSource);
  if (blockers.includes('NO_PROVINCE')) return fail('PROVINCE_REQUIRED');
  if (blockers.includes('NO_CONSENTED_PHONE')) return fail('NO_CONSENTED_PHONE');
  const body = blockers.length === 0 ? buildDraftBody(p.id, p as DraftSource, proposedName) : null;
  if (!body) return fail('DRAFT_NOT_READY');

  const sent = await sendDraft(token, body, opts);
  if (sent.kind === 'checklist-incomplete') return fail('CHECKLIST_INCOMPLETE');
  if (sent.kind === 'cooling-off') return fail('COOLING_OFF_NOT_MET', sent.earliestOn ?? undefined);
  if (sent.kind === 'conflict') return fail('DRAFT_CONFLICT');
  if (sent.kind === 'invalid') return fail('INVALID');
  if (sent.kind === 'forbidden') return fail('FORBIDDEN');
  if (sent.kind === 'busy') return fail('DRAFT_BUSY');

  const store = () => {
    return withLegalEntities(ctx.db, ctx.legalEntityIds, async (tx) => {
    await tx.$queryRaw`SELECT 1 FROM prospects WHERE id = ${p.id}::uuid FOR UPDATE`;
    // hydromart answers a replay of the same draft with 200 and the same id: there is nothing new to keep.
    const now = await tx.prospect.findUnique({ where: { id: p.id }, select: { depotDraftId: true, depotDraftStatus: true } });
    if (sent.kind === 'sent' && now?.depotDraftStatus === 'DRAFT' && now.depotDraftId === sent.draftId) return { ok: true as const, draftId: sent.draftId };
    if (sent.kind === 'already-onboarded') {
      // HQ activated it already: keep the depot, and the event (or its replay) moves the stage.
      await tx.prospect.update({
        where: { id: p.id },
        data: { depotDraftStatus: 'ACTIVATED', ...(sent.depotId ? { onboardedDepotId: sent.depotId } : {}), ...(sent.depotCode ? { onboardedDepotCode: sent.depotCode } : {}) },
      });
      return fail('ALREADY_ONBOARDED');
    }
    await tx.prospect.update({ where: { id: p.id }, data: { depotDraftId: sent.draftId, depotDraftStatus: 'DRAFT', draftSentAt: at } });
    await tx.prospectHistory.create({
      data: { prospectId: p.id, legalEntityId: p.legalEntityId, kind: 'DRAFT', fromValue: p.depotDraftStatus, toValue: 'DRAFT', byAccountId: ctx.actor, at },
    });
    return { ok: true as const, draftId: sent.draftId };
  });
  };

  try {
    return await store();
  } catch (error) {
    // The unique index on onboarded_depot_id: hydromart says this depot is active, and another calon mitra already holds it.
    if (sent.kind === 'already-onboarded' && (error as { code?: string })?.code === 'P2002') {
      await sendAlarm(`crm: depot ${sent.depotId ?? 'unknown'} is already marked on another calon mitra (draft of prospect ${p.id}); check by hand`);
      return fail('ALREADY_ONBOARDED');
    }
    throw error;
  }
}
