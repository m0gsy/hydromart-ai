// AI-13a: the CRM's writes. Every function runs in one transaction scoped to the caller's legal
// entities (row level security, src/lib/legal-entity-scope.ts), so a prospect of another entity
// is simply not found; and every change of stage, PIC, checklist, prospectus or consent writes
// its prospect_history row in that same transaction. Notes, follow-ups and the other free text
// are personal data: nothing here, or in src/lib/crm at all, may reach an LLM (isolation.test.ts).
//
// Callers (pages, AI-13b) must already hold prospectCrm; this layer only knows the entities.
import type {
  CapitalRange,
  ChecklistItem,
  ChecklistStatus,
  LocationOwnership,
  Prisma,
  PrismaClient,
  ProspectSource,
  ProspectStage,
  Responsiveness,
  ScoreLabel,
  Seriousness,
  StartPlan,
} from '@/generated/prisma/client';
import { withLegalEntities } from '@/lib/legal-entity-scope';
import { addDays, wibDate } from '@/lib/read/format';

import { FORM_QUEUE_ACCOUNT } from '@/lib/leads/queue';

import { toE164 } from './phone';
import { rescoreProspect, scoreColumns, scoreSettings } from './scoring';
import { CAPITAL, OWNERSHIP, SOURCE, START_PLAN } from './labels';
import { checkStageMove, type StageError } from './stages';

export type Ctx = {
  db: PrismaClient;
  /** The legal entities the caller may act for (crmAccess). */
  legalEntityIds: readonly string[];
  /** The caller's hydromart account id. */
  actor: string;
  now?: Date;
};

export type CrmError =
  | StageError
  | 'NOT_FOUND'
  | 'ALREADY_TAKEN'
  | 'INVALID'
  | 'PHONE_INVALID'
  | 'ENTITY_NOT_ALLOWED'
  | 'PROSPECT_CLOSED'
  | 'PROSPECTUS_EXISTS'
  | 'CORRECTION_PENDING'
  | 'NO_ACTIVE_PROSPECTUS'
  | 'NOT_PENDING'
  | 'SAME_PERSON'
  | 'NO_ACTIVE_CONSENT'
  | 'PROSPECT_SIGNED'
  | 'HAS_INVOICE'
  | 'HANDOVER_STATE'
  | 'LEGACY_UNAVAILABLE'
  | 'DRAFT_NOT_READY'
  | 'PROVINCE_REQUIRED'
  | 'NO_CONSENTED_PHONE'
  | 'DRAFT_CONFLICT'
  | 'DRAFT_BUSY'
  | 'ALREADY_ONBOARDED'
  | 'CHECKLIST_INCOMPLETE'
  | 'FORBIDDEN'
  | 'POINTS_INVALID'
  | 'LABEL_NOTE_REQUIRED'
  | 'SIM_INPUT_INVALID'
  | 'SUGGESTION_NOTE'
  | 'SUGGESTION_PERSONAL'
  | 'SUGGESTION_DECIDED'
  | 'SUGGESTION_PIC_INACTIVE';
export type Fail = { ok: false; error: CrmError; earliestOn?: string };
export type Ok<T = object> = { ok: true } & T;
const fail = (error: CrmError, extra: { earliestOn?: string } = {}): Fail => ({ ok: false, error, ...extra });
const nowOf = (ctx: Ctx) => ctx.now ?? new Date();
const run = <T>(ctx: Ctx, work: (tx: Prisma.TransactionClient) => Promise<T>) => withLegalEntities(ctx.db, ctx.legalEntityIds, work);
const text = (s: string | null | undefined) => (s ?? '').trim();
/** Any id the database would take as a uuid: hex 8-4-4-4-12, whatever its version or variant. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const badId = (...ids: string[]) => ids.some((id) => !UUID.test(id));
const tooLong = (max: number, ...values: (string | null | undefined)[]) => values.some((v) => text(v).length > max);
const isDay = (s: string) => /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(s) && addDays(s, 0) === s;

/** Locks the prospect row for this transaction and returns it; null when it is not in scope. */
export async function lockProspect(tx: Prisma.TransactionClient, id: string) {
  if (badId(id)) return null;
  await tx.$queryRaw`SELECT 1 FROM prospects WHERE id = ${id}::uuid FOR UPDATE`;
  return tx.prospect.findUnique({ where: { id } });
}

export type Prospect = NonNullable<Awaited<ReturnType<typeof lockProspect>>>;
type Kind = 'STAGE' | 'PIC' | 'LABEL_OVERRIDE' | 'CHECKLIST' | 'PROSPECTUS' | 'DRAFT' | 'ONBOARDED' | 'CONSENT' | 'ASSESSMENT' | 'DETAILS' | 'SIMULATION' | 'QUOTE' | 'INVOICE' | 'SUGGESTION';

export const history = (
  tx: Prisma.TransactionClient,
  p: Pick<Prospect, 'id' | 'legalEntityId'>,
  kind: Kind,
  by: string | null,
  change: { from?: string | null; to?: string | null; note?: string | null },
  at: Date,
) =>
  tx.prospectHistory.create({
    data: {
      prospectId: p.id,
      legalEntityId: p.legalEntityId,
      kind,
      fromValue: change.from ?? null,
      toValue: change.to ?? null,
      note: change.note ?? null,
      byAccountId: by,
      at,
    },
  });

// ---- create -----------------------------------------------------------------------------

export type NewProspect = {
  legalEntityId: string;
  fullName: string;
  city: string;
  province?: string;
  occupation?: string;
  capitalRange?: CapitalRange;
  locationOwnership?: LocationOwnership;
  packageInterest?: string;
  startPlan?: StartPlan;
  source: ProspectSource;
  /** Defaults to the caller. */
  picAccountId?: string;
  /** The first number is the primary one. `consent` is set when the person agreed to be contacted. */
  phones: { number: string; consent?: { source: string; version: string } }[];
  legacyApplicationId?: string;
  /** The legacy import starts an application already in verification or survey as QUALIFIED. */
  initialStage?: 'NEW' | 'QUALIFIED';
  /** The day the data was first held (the legacy import): the retention clock counts from it. */
  createdAt?: Date;
  /** The depot name an applicant proposed, 3 to 80 characters: the default of the draft form. */
  proposedDepotName?: string;
  /** AK-5b: the place text of the form, 3 to 120 characters, and the BPS kecamatan it matched. */
  locationText?: string;
  districtCode?: string;
  districtName?: string;
  /** The note of the creation STAGE row (null to NEW): for the import, where the application came from. */
  createNote?: string;
  /** The note of the STAGE row NEW to QUALIFIED, when initialStage is QUALIFIED. */
  stageNote?: string;
  formConsentVersion?: string;
  formConsentAt?: Date;
  /** AI-17: runs in the creation transaction after the prospect row exists (the first-touch attribution), so a crash leaves neither half. */
  inTx?: (tx: Prisma.TransactionClient, prospectId: string) => Promise<void>;
};

/**
 * Creates a prospect, or says which one already holds one of its phone numbers. The E.164 dedupe
 * is per legal entity on purpose: it looks across the caller's entities (what the caller may see),
 * and the unique index (legal_entity_id, e164) is the backstop inside one entity; the same person
 * in two entities the caller cannot both see is two records.
 */
export async function createProspect(ctx: Ctx, input: NewProspect): Promise<Ok<{ prospectId: string }> | Fail | { ok: false; duplicateOf: string }> {
  if (!ctx.legalEntityIds.some((id) => id.toLowerCase() === input.legalEntityId.toLowerCase())) return fail('ENTITY_NOT_ALLOWED');
  const fullName = text(input.fullName);
  const city = text(input.city);
  const interest = text(input.packageInterest) || null;
  const pic = input.picAccountId ?? ctx.actor;
  if (badId(ctx.actor, input.legalEntityId, pic) || (input.legacyApplicationId !== undefined && badId(input.legacyApplicationId))) return fail('INVALID');
  if (fullName.length < 2 || tooLong(120, fullName) || city.length < 1 || tooLong(80, city, input.province, input.occupation) || tooLong(60, interest) || tooLong(120, input.locationText, input.districtName) || tooLong(7, input.districtCode)) {
    return fail('INVALID');
  }
  if (input.proposedDepotName !== undefined && (input.proposedDepotName.length < 3 || input.proposedDepotName.length > 80)) return fail('INVALID');
  if (input.phones.length === 0) return fail('PHONE_INVALID');
  const phones = new Map<string, NewProspect['phones'][number]>();
  for (const phone of input.phones) {
    const e164 = toE164(phone.number);
    if (!e164) return fail('PHONE_INVALID');
    if (phone.consent && (text(phone.consent.source).length < 1 || tooLong(100, phone.consent.source, phone.consent.version))) return fail('INVALID');
    if (!phones.has(e164)) phones.set(e164, phone);
  }
  const at = nowOf(ctx);
  const entity = input.legalEntityId.toLowerCase();
  const duplicate = (tx: Prisma.TransactionClient) =>
    tx.prospectPhone.findFirst({ where: { e164: { in: [...phones.keys()] } }, select: { prospectId: true } });
  try {
    return await run(ctx, async (tx) => {
      const found = await duplicate(tx);
      if (found) return { ok: false as const, duplicateOf: found.prospectId };
      const score = scoreColumns(
        { capitalRange: input.capitalRange ?? 'UNKNOWN', locationOwnership: input.locationOwnership ?? 'UNKNOWN', seriousness: 'NOT_ASSESSED', startPlan: input.startPlan ?? 'UNDECIDED', responsiveness: 'NOT_ASSESSED' },
        await scoreSettings(tx, entity, true),
        at,
      );
      const p = await tx.prospect.create({
        data: {
          ...score,
          stage: input.initialStage,
          ...(input.createdAt ? { createdAt: input.createdAt } : {}),
          proposedDepotName: input.proposedDepotName ?? null,
          locationText: input.locationText ?? null,
          districtCode: input.districtCode ?? null,
          districtName: input.districtName ?? null,
          legalEntityId: entity,
          fullName,
          city,
          province: text(input.province) || null,
          occupation: text(input.occupation) || null,
          capitalRange: input.capitalRange,
          locationOwnership: input.locationOwnership,
          packageInterest: interest,
          startPlan: input.startPlan,
          source: input.source,
          picAccountId: pic,
          createdBy: ctx.actor,
          legacyApplicationId: input.legacyApplicationId ?? null,
          formConsentVersion: input.formConsentVersion ?? null,
          formConsentAt: input.formConsentAt ?? null,
        },
      });
      // Not a nested create: under the composite (prospectId, legalEntityId) relation Prisma fills
      // the entity from the parent and refuses it in a nested child, while its types allow it.
      await tx.prospectPhone.createMany({
        data: [...phones].map(([e164, phone], i) => ({
          prospectId: p.id,
          legalEntityId: entity,
          e164,
          isPrimary: i === 0,
          consent: phone.consent !== undefined,
          consentAt: phone.consent ? at : null,
          consentSource: phone.consent ? text(phone.consent.source) : null,
          consentVersion: phone.consent ? text(phone.consent.version) : null,
        })),
      });
      await history(tx, p, 'STAGE', ctx.actor, { from: null, to: 'NEW', note: text(input.createNote) || null }, at);
      if (input.initialStage === 'QUALIFIED') await history(tx, p, 'STAGE', ctx.actor, { from: 'NEW', to: 'QUALIFIED', note: text(input.stageNote) || null }, at);
      for (const [e164, phone] of phones) {
        if (phone.consent) await history(tx, p, 'CONSENT', ctx.actor, { from: 'NONE', to: 'GIVEN', note: e164 }, at);
      }
      await input.inTx?.(tx, p.id);
      return { ok: true as const, prospectId: p.id };
    });
  } catch (error) {
    // Two creates with the same number at once: the unique index let one through.
    if ((error as { code?: string }).code !== 'P2002') throw error;
    const found = await run(ctx, duplicate);
    if (found) return { ok: false, duplicateOf: found.prospectId };
    throw error;
  }
}

// ---- PIC and stage ----------------------------------------------------------------------

export async function assignPic(ctx: Ctx, prospectId: string, picAccountId: string, note?: string): Promise<Ok | Fail> {
  if (badId(ctx.actor, prospectId, picAccountId) || tooLong(2000, note)) return fail('INVALID');
  return run(ctx, async (tx) => {
    const p = await lockProspect(tx, prospectId);
    if (!p) return fail('NOT_FOUND');
    await changePic(tx, p, ctx.actor, picAccountId, text(note) || null, nowOf(ctx));
    return { ok: true };
  });
}

/** The PIC change itself, inside a transaction that holds the prospect's lock (also used by a suggestion that is accepted). */
export async function changePic(tx: Prisma.TransactionClient, p: Prospect, actor: string, picAccountId: string, note: string | null, at: Date) {
  if (p.picAccountId === picAccountId) return;
  await tx.prospect.update({ where: { id: p.id }, data: { picAccountId } });
  await history(tx, p, 'PIC', actor, { from: p.picAccountId, to: picAccountId, note }, at);
}

/**
 * Ambil (AI-14): the caller takes a lead of the public form out of the shared queue. One guarded
 * update, so of two people who tap at once exactly one wins and the other is told ALREADY_TAKEN.
 */
export async function takeFromQueue(ctx: Ctx, prospectId: string): Promise<Ok | Fail> {
  if (badId(ctx.actor, prospectId)) return fail('INVALID');
  return run(ctx, async (tx) => {
    const p = await tx.prospect.findUnique({ where: { id: prospectId } });
    if (!p) return fail('NOT_FOUND');
    const { count } = await tx.prospect.updateMany({ where: { id: p.id, picAccountId: FORM_QUEUE_ACCOUNT }, data: { picAccountId: ctx.actor } });
    if (count === 0) return fail('ALREADY_TAKEN');
    await history(tx, p, 'PIC', ctx.actor, { from: FORM_QUEUE_ACCOUNT, to: ctx.actor, note: 'diambil dari antrean formulir' }, nowOf(ctx));
    return { ok: true };
  });
}

export type StageChange = { to: ProspectStage; note?: string; lostReason?: string; agreementSignedOn?: string };

export async function changeStage(ctx: Ctx, prospectId: string, change: StageChange): Promise<Ok | Fail> {
  if (badId(ctx.actor, prospectId) || tooLong(2000, change.note, change.lostReason)) return fail('INVALID');
  const at = nowOf(ctx);
  return run(ctx, async (tx) => {
    const p = await lockProspect(tx, prospectId);
    if (!p) return fail('NOT_FOUND');
    const active = await tx.prospectusHandover.findFirst({ where: { prospectId: p.id, status: 'ACTIVE' } });
    const move = { from: p.stage, to: change.to, note: change.note, lostReason: change.lostReason, agreementSignedOn: change.agreementSignedOn };
    const refused = checkStageMove({ ...move, handedOn: active?.handedOn ?? null, today: wibDate(at) });
    if (refused) return fail(refused, refused === 'COOLING_OFF_NOT_MET' && active ? { earliestOn: addDays(active.handedOn, 14) } : {});
    const data: Prisma.ProspectUpdateInput = { stage: change.to };
    if (change.to === 'LOST') Object.assign(data, { lostReason: text(change.lostReason), lostAt: at });
    if (change.to === 'WON') Object.assign(data, { wonAt: at, agreementSignedOn: change.agreementSignedOn });
    await tx.prospect.update({ where: { id: p.id }, data });
    const note =
      change.to === 'LOST'
        ? text(change.lostReason)
        : change.to === 'WON'
          ? [`agreementSignedOn=${change.agreementSignedOn}`, text(change.note)].filter(Boolean).join('; ')
          : text(change.note) || null;
    await history(tx, p, 'STAGE', ctx.actor, { from: p.stage, to: change.to, note }, at);
    return { ok: true };
  });
}

// ---- prospectus handover ----------------------------------------------------------------

/**
 * The handover triggers of the database refuse what the services already check for, and say so
 * when a writer got round them or two writers raced. Such a refusal is a state the screen can
 * word (HANDOVER_STATE), not a failure.
 */
const HANDOVER_REFUSAL = /prospectus handover|handover it replaces|a correction is decided|by correction, not/;
async function handoverGuard<T>(work: () => Promise<T>): Promise<T | Fail> {
  try {
    return await work();
  } catch (error) {
    if (HANDOVER_REFUSAL.test((error as Error)?.message ?? '')) return fail('HANDOVER_STATE');
    throw error;
  }
}

export type Handover = { handedOn: string; versionLabel: string; sha256: string; receiptRef: string };

function badHandover(h: Handover, today: string): boolean {
  return (
    !isDay(h.handedOn) ||
    h.handedOn > today ||
    !/^[0-9a-f]{64}$/.test(h.sha256) ||
    text(h.versionLabel).length < 1 ||
    text(h.versionLabel).length > 40 ||
    text(h.receiptRef).length < 1 ||
    text(h.receiptRef).length > 200
  );
}

/**
 * The first handover of a prospectus: ACTIVE at once, and its date is locked from then on. The
 * stage PRESENTATION is "prospectus handed over", so a prospect still before it moves there in
 * the same transaction, with its STAGE history row.
 */
export async function recordProspectus(ctx: Ctx, prospectId: string, h: Handover): Promise<Ok<{ handoverId: string }> | Fail> {
  const at = nowOf(ctx);
  if (badId(ctx.actor, prospectId) || badHandover(h, wibDate(at))) return fail('INVALID');
  return handoverGuard(() => run(ctx, async (tx) => {
    const p = await lockProspect(tx, prospectId);
    if (!p) return fail('NOT_FOUND');
    if (['WON', 'LOST', 'ONBOARDING'].includes(p.stage)) return fail('PROSPECT_CLOSED');
    const open = await tx.prospectusHandover.findFirst({ where: { prospectId: p.id, status: { in: ['ACTIVE', 'PENDING_CORRECTION'] } } });
    if (open) return fail('PROSPECTUS_EXISTS');
    const row = await tx.prospectusHandover.create({
      data: { prospectId: p.id, legalEntityId: p.legalEntityId, ...h, versionLabel: text(h.versionLabel), receiptRef: text(h.receiptRef), status: 'ACTIVE', recordedBy: ctx.actor, recordedAt: at },
    });
    await history(tx, p, 'PROSPECTUS', ctx.actor, { to: h.handedOn, note: `diserahkan ${h.versionLabel}` }, at);
    if (p.stage !== 'PRESENTATION' && p.stage !== 'NEGOTIATION') {
      await tx.prospect.update({ where: { id: p.id }, data: { stage: 'PRESENTATION' } });
      await history(tx, p, 'STAGE', ctx.actor, { from: p.stage, to: 'PRESENTATION', note: 'prospektus diserahkan' }, at);
    }
    return { ok: true, handoverId: row.id };
  }));
}

/** A different date or document for the locked handover: a new row that a second person approves. */
export async function requestProspectusCorrection(ctx: Ctx, prospectId: string, h: Handover): Promise<Ok<{ handoverId: string }> | Fail> {
  const at = nowOf(ctx);
  if (badId(ctx.actor, prospectId) || badHandover(h, wibDate(at))) return fail('INVALID');
  return handoverGuard(() => run(ctx, async (tx) => {
    const p = await lockProspect(tx, prospectId);
    if (!p) return fail('NOT_FOUND');
    if (['WON', 'LOST', 'ONBOARDING'].includes(p.stage)) return fail('PROSPECT_CLOSED');
    const rows = await tx.prospectusHandover.findMany({ where: { prospectId: p.id, status: { in: ['ACTIVE', 'PENDING_CORRECTION'] } } });
    if (rows.some((r) => r.status === 'PENDING_CORRECTION')) return fail('CORRECTION_PENDING');
    const active = rows.find((r) => r.status === 'ACTIVE');
    if (!active) return fail('NO_ACTIVE_PROSPECTUS');
    const row = await tx.prospectusHandover.create({
      data: { prospectId: p.id, legalEntityId: p.legalEntityId, ...h, versionLabel: text(h.versionLabel), receiptRef: text(h.receiptRef), status: 'PENDING_CORRECTION', supersedesId: active.id, recordedBy: ctx.actor, recordedAt: at },
    });
    await history(tx, p, 'PROSPECTUS', ctx.actor, { from: active.handedOn, to: h.handedOn, note: 'koreksi diajukan' }, at);
    return { ok: true, handoverId: row.id };
  }));
}

/** The second person's decision. The approver must not be whoever asked for the correction. */
export async function decideProspectusCorrection(ctx: Ctx, handoverId: string, approve: boolean): Promise<Ok | Fail> {
  const at = nowOf(ctx);
  if (badId(ctx.actor, handoverId)) return fail('INVALID');
  return handoverGuard(() => run(ctx, async (tx) => {
    const row = await tx.prospectusHandover.findUnique({ where: { id: handoverId } });
    if (!row) return fail('NOT_FOUND');
    const p = await lockProspect(tx, row.prospectId);
    const pending = await tx.prospectusHandover.findUnique({ where: { id: handoverId } });
    if (!p || !pending) return fail('NOT_FOUND');
    if (pending.status !== 'PENDING_CORRECTION') return fail('NOT_PENDING');
    // Two different people suffice: only the requester is barred (the database checks it too).
    if (pending.recordedBy === ctx.actor) return fail('SAME_PERSON');
    if (['WON', 'LOST', 'ONBOARDING'].includes(p.stage)) return fail('PROSPECT_CLOSED');
    const old = pending.supersedesId ? await tx.prospectusHandover.findUnique({ where: { id: pending.supersedesId } }) : null;
    if (approve) {
      if (old?.status === 'ACTIVE') await tx.prospectusHandover.update({ where: { id: old.id }, data: { status: 'SUPERSEDED' } });
      await tx.prospectusHandover.update({ where: { id: pending.id }, data: { status: 'ACTIVE', approvedBy: ctx.actor, approvedAt: at } });
    } else {
      await tx.prospectusHandover.update({ where: { id: pending.id }, data: { status: 'REJECTED', approvedBy: ctx.actor, approvedAt: at } });
    }
    await history(tx, p, 'PROSPECTUS', ctx.actor, { from: old?.handedOn, to: pending.handedOn, note: approve ? 'koreksi disetujui' : 'koreksi ditolak' }, at);
    return { ok: true };
  }));
}

// ---- checklist, follow-ups, notes -------------------------------------------------------

export async function setChecklistItem(ctx: Ctx, prospectId: string, item: ChecklistItem, status: ChecklistStatus, note?: string): Promise<Ok | Fail> {
  const at = nowOf(ctx);
  if (badId(ctx.actor, prospectId) || tooLong(2000, note)) return fail('INVALID');
  return run(ctx, async (tx) => {
    const p = await lockProspect(tx, prospectId);
    if (!p) return fail('NOT_FOUND');
    const before = await tx.prospectChecklist.findUnique({ where: { prospectId_item: { prospectId: p.id, item } } });
    const verified = status === 'VERIFIED';
    const data = { status, note: text(note) || null, updatedBy: ctx.actor, updatedAt: at, verifiedBy: verified ? ctx.actor : null, verifiedAt: verified ? at : null };
    await tx.prospectChecklist.upsert({
      where: { prospectId_item: { prospectId: p.id, item } },
      create: { prospectId: p.id, legalEntityId: p.legalEntityId, item, ...data },
      update: data,
    });
    await history(tx, p, 'CHECKLIST', ctx.actor, { from: `${item}:${before?.status ?? 'NOT_STARTED'}`, to: `${item}:${status}`, note: text(note) || null }, at);
    return { ok: true };
  });
}

/** The prospect's next open follow-up, kept on the row so a list can sort by it. */
async function refreshNextFollowUp(tx: Prisma.TransactionClient, prospectId: string) {
  const next = await tx.prospectFollowUp.findFirst({ where: { prospectId, doneAt: null }, orderBy: { dueAt: 'asc' } });
  await tx.prospect.update({ where: { id: prospectId }, data: { nextFollowUpAt: next?.dueAt ?? null } });
}

export async function addFollowUp(ctx: Ctx, prospectId: string, f: { dueAt: Date; assignedTo?: string; note?: string }): Promise<Ok<{ followUpId: string }> | Fail> {
  if (badId(ctx.actor, prospectId, f.assignedTo ?? ctx.actor) || Number.isNaN(f.dueAt.getTime()) || tooLong(2000, f.note)) return fail('INVALID');
  return run(ctx, async (tx) => {
    const p = await lockProspect(tx, prospectId);
    if (!p) return fail('NOT_FOUND');
    return { ok: true, followUpId: await createFollowUp(tx, p, ctx.actor, { ...f, assignedTo: f.assignedTo ?? ctx.actor }, nowOf(ctx)) };
  });
}

/** The follow-up itself, inside a transaction that holds the prospect's lock (also used by a suggestion that is accepted). */
export async function createFollowUp(tx: Prisma.TransactionClient, p: Prospect, actor: string, f: { dueAt: Date; assignedTo: string; note?: string }, at: Date): Promise<string> {
  const row = await tx.prospectFollowUp.create({
    data: { prospectId: p.id, legalEntityId: p.legalEntityId, dueAt: f.dueAt, assignedTo: f.assignedTo, note: text(f.note) || null, createdBy: actor, createdAt: at },
  });
  await refreshNextFollowUp(tx, p.id);
  return row.id;
}

export async function completeFollowUp(ctx: Ctx, followUpId: string): Promise<Ok | Fail> {
  if (badId(ctx.actor, followUpId)) return fail('INVALID');
  return run(ctx, async (tx) => {
    const row = await tx.prospectFollowUp.findUnique({ where: { id: followUpId } });
    if (!row) return fail('NOT_FOUND');
    const p = await lockProspect(tx, row.prospectId);
    if (!p) return fail('NOT_FOUND');
    if (row.doneAt === null) await tx.prospectFollowUp.update({ where: { id: row.id }, data: { doneAt: nowOf(ctx), doneBy: ctx.actor } });
    await refreshNextFollowUp(tx, p.id);
    return { ok: true };
  });
}

export async function addNote(ctx: Ctx, prospectId: string, body: string): Promise<Ok<{ noteId: string }> | Fail> {
  const clean = text(body);
  if (badId(ctx.actor, prospectId) || clean.length < 1 || clean.length > 2000) return fail('INVALID');
  return run(ctx, async (tx) => {
    const p = await lockProspect(tx, prospectId);
    if (!p) return fail('NOT_FOUND');
    const row = await tx.prospectNote.create({ data: { prospectId: p.id, legalEntityId: p.legalEntityId, body: clean, byAccountId: ctx.actor, at: nowOf(ctx) } });
    return { ok: true, noteId: row.id };
  });
}

// ---- consent and purge ------------------------------------------------------------------

async function phoneOf(tx: Prisma.TransactionClient, phoneId: string) {
  if (badId(phoneId)) return null;
  const phone = await tx.prospectPhone.findUnique({ where: { id: phoneId } });
  const p = phone ? await lockProspect(tx, phone.prospectId) : null;
  return phone && p ? { phone, p } : null;
}

/** The person agreed to be contacted on this number (source: where it was given, version: of the text they saw). */
export async function setPhoneConsent(ctx: Ctx, phoneId: string, c: { source: string; version: string }): Promise<Ok | Fail> {
  if (badId(ctx.actor, phoneId) || text(c.source).length < 1 || text(c.version).length < 1 || tooLong(100, c.source, c.version)) return fail('INVALID');
  const at = nowOf(ctx);
  return run(ctx, async (tx) => {
    const found = await phoneOf(tx, phoneId);
    if (!found) return fail('NOT_FOUND');
    await tx.prospectPhone.update({
      where: { id: phoneId },
      data: { consent: true, consentAt: at, consentSource: text(c.source), consentVersion: text(c.version), withdrawnAt: null },
    });
    await history(tx, found.p, 'CONSENT', ctx.actor, { from: found.phone.consent && !found.phone.withdrawnAt ? 'GIVEN' : 'NONE', to: 'GIVEN', note: found.phone.e164 }, at);
    return { ok: true };
  });
}

/** Idempotent: with no active consent it changes nothing, writes no history, and says so. */
export async function withdrawConsent(ctx: Ctx, phoneId: string): Promise<Ok | Fail> {
  const at = nowOf(ctx);
  if (badId(ctx.actor, phoneId)) return fail('INVALID');
  return run(ctx, async (tx) => {
    const found = await phoneOf(tx, phoneId);
    if (!found) return fail('NOT_FOUND');
    if (!found.phone.consent || found.phone.withdrawnAt) return fail('NO_ACTIVE_CONSENT');
    await tx.prospectPhone.update({ where: { id: phoneId }, data: { consent: false, withdrawnAt: at } });
    await history(tx, found.p, 'CONSENT', ctx.actor, { from: 'GIVEN', to: 'WITHDRAWN', note: found.phone.e164 }, at);
    return { ok: true };
  });
}

/**
 * D8, on request: the prospect and everything under it are deleted at once, history included.
 * A WON or onboarded prospect is a signed agreement and is refused. One log line says who did it
 * (ids only, no personal data), since the history goes with the prospect.
 */
export async function requestPurge(ctx: Ctx, prospectId: string): Promise<Ok | Fail> {
  if (badId(ctx.actor, prospectId)) return fail('INVALID');
  return run(ctx, async (tx) => {
    const p = await lockProspect(tx, prospectId);
    if (!p) return fail('NOT_FOUND');
    if (p.stage === 'WON' || p.stage === 'ONBOARDING') return fail('PROSPECT_SIGNED');
    // An invoice is a financial record kept 10 years (AI-25b): the prospect it names stays, the database refuses the delete.
    if ((await tx.invoice.count({ where: { prospectId: p.id } })) > 0) return fail('HAS_INVOICE');
    await tx.prospect.delete({ where: { id: p.id } });
    console.warn('crm: purge on request', JSON.stringify({ prospectId: p.id, legalEntityId: p.legalEntityId, byAccountId: ctx.actor }));
    return { ok: true };
  });
}

// ---- score inputs and the manual label (AI-13c) ----------------------------------------------

/** What Sales judges on the detail page: how serious and how responsive. The score is recomputed at once. */
export async function setAssessment(ctx: Ctx, prospectId: string, a: { seriousness: Seriousness; responsiveness: Responsiveness }, via = ''): Promise<Ok | Fail> {
  if (badId(ctx.actor, prospectId)) return fail('INVALID');
  return run(ctx, async (tx) => {
    const p = await lockProspect(tx, prospectId);
    if (!p) return fail('NOT_FOUND');
    const before = `${p.seriousness}/${p.responsiveness}`;
    const after = `${a.seriousness}/${a.responsiveness}`;
    await tx.prospect.update({ where: { id: p.id }, data: { seriousness: a.seriousness, responsiveness: a.responsiveness } });
    await rescoreProspect(tx, p.id, nowOf(ctx));
    if (before !== after) await history(tx, p, 'ASSESSMENT', ctx.actor, { from: before, to: after, note: via || null }, nowOf(ctx));
    return { ok: true };
  });
}

/**
 * Sales sets the label by hand (or clears it with null): the note is required either way, the
 * change is a LABEL_OVERRIDE history row from the label shown before to the label shown now, and
 * the score itself is left as computed.
 */
export async function overrideLabel(ctx: Ctx, prospectId: string, label: ScoreLabel | null, note: string): Promise<Ok | Fail> {
  const clean = text(note);
  if (badId(ctx.actor, prospectId) || tooLong(2000, clean)) return fail('INVALID');
  if (clean.length < 1) return fail('LABEL_NOTE_REQUIRED');
  const at = nowOf(ctx);
  return run(ctx, async (tx) => {
    const p = await lockProspect(tx, prospectId);
    if (!p) return fail('NOT_FOUND');
    const before = p.scoreLabelOverride ?? p.scoreLabel;
    await tx.prospect.update({
      where: { id: p.id },
      data: label ? { scoreLabelOverride: label, overrideBy: ctx.actor, overrideAt: at } : { scoreLabelOverride: null, overrideBy: null, overrideAt: null },
    });
    await history(tx, p, 'LABEL_OVERRIDE', ctx.actor, { from: before, to: label ?? p.scoreLabel, note: clean }, at);
    return { ok: true };
  });
}

// ---- the data of a calon mitra ----------------------------------------------------------

export type Details = {
  fullName: string;
  city: string;
  province?: string;
  occupation?: string;
  packageInterest?: string;
  capitalRange: CapitalRange;
  locationOwnership: LocationOwnership;
  startPlan: StartPlan;
  source: ProspectSource;
};

/**
 * Edits the lead's data with the limits of creation (here and in the database), rescores in the same
 * transaction, and writes one DETAILS history row naming what changed: enum fields as from to
 * (in words), free-text fields by field name only, never by value. Nothing changed, nothing written.
 */
export async function updateDetails(ctx: Ctx, prospectId: string, d: Details, via = ''): Promise<Ok | Fail> {
  const fullName = text(d.fullName);
  const city = text(d.city);
  const province = text(d.province) || null;
  const occupation = text(d.occupation) || null;
  const packageInterest = text(d.packageInterest) || null;
  if (badId(ctx.actor, prospectId)) return fail('INVALID');
  if (fullName.length < 2 || tooLong(120, fullName) || city.length < 1 || tooLong(80, city, province, occupation) || tooLong(60, packageInterest)) return fail('INVALID');
  const at = nowOf(ctx);
  return run(ctx, async (tx) => {
    const p = await lockProspect(tx, prospectId);
    if (!p) return fail('NOT_FOUND');
    // LOST and onboarded prospects are finished. A WON one may still be corrected until a depot draft
    // has been sent (and not refused): the draft takes its city and province.
    if (p.stage === 'LOST' || p.stage === 'ONBOARDING') return fail('PROSPECT_CLOSED');
    if (p.stage === 'WON' && p.depotDraftStatus !== null && p.depotDraftStatus !== 'REJECTED') return fail('PROSPECT_CLOSED');
    const changes: string[] = [];
    const text_ = (name: string, from: string | null, to: string | null) => from !== to && changes.push(`${name} diubah`);
    const pick = (name: string, table: Record<string, string>, from: string, to: string) => from !== to && changes.push(`${name}: ${table[from]} menjadi ${table[to]}`);
    text_('Nama', p.fullName, fullName);
    text_('Kota', p.city, city);
    text_('Provinsi', p.province, province);
    text_('Pekerjaan', p.occupation, occupation);
    text_('Paket diminati', p.packageInterest, packageInterest);
    pick('Kisaran modal', CAPITAL, p.capitalRange, d.capitalRange);
    pick('Lokasi', OWNERSHIP, p.locationOwnership, d.locationOwnership);
    pick('Rencana mulai', START_PLAN, p.startPlan, d.startPlan);
    pick('Sumber', SOURCE, p.source, d.source);
    if (changes.length === 0) return { ok: true };
    await tx.prospect.update({
      where: { id: p.id },
      data: { fullName, city, province, occupation, packageInterest, capitalRange: d.capitalRange, locationOwnership: d.locationOwnership, startPlan: d.startPlan, source: d.source },
    });
    await rescoreProspect(tx, p.id, at);
    await history(tx, p, 'DETAILS', ctx.actor, { note: changes.join('; ') + via }, at);
    return { ok: true };
  });
}

/** AI-27: the one field a person accepted from an AI suggestion. */
export type SuggestedField =
  | { field: 'capitalRange'; value: CapitalRange }
  | { field: 'locationOwnership'; value: LocationOwnership }
  | { field: 'startPlan'; value: StartPlan }
  | { field: 'seriousness'; value: Seriousness };

/**
 * "Saran isian" accepted by a person: the existing path as that person (setAssessment for seriousness, updateDetails for the rest), so the
 * deterministic rescoring and the closed-prospect rules apply as for a hand edit. The AI never sets the score or the stage; the history row
 * ends "(diisi dari saran AI)".
 */
export async function applySuggestedField(ctx: Ctx, prospectId: string, s: SuggestedField): Promise<Ok | Fail> {
  if (badId(ctx.actor, prospectId)) return fail('INVALID');
  const p = await run(ctx, (tx) => tx.prospect.findUnique({ where: { id: prospectId } }));
  if (!p) return fail('NOT_FOUND');
  const via = ' (diisi dari saran AI)';
  if (s.field === 'seriousness') return setAssessment(ctx, prospectId, { seriousness: s.value, responsiveness: p.responsiveness }, via.trim());
  return updateDetails(
    ctx,
    prospectId,
    {
      fullName: p.fullName,
      city: p.city,
      province: p.province ?? undefined,
      occupation: p.occupation ?? undefined,
      packageInterest: p.packageInterest ?? undefined,
      capitalRange: p.capitalRange,
      locationOwnership: p.locationOwnership,
      startPlan: p.startPlan,
      source: p.source,
      [s.field]: s.value,
    },
    via,
  );
}
