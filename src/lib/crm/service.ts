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
  StartPlan,
} from '@/generated/prisma/client';
import { withLegalEntities } from '@/lib/legal-entity-scope';
import { addDays, wibDate } from '@/lib/read/format';

import { toE164 } from './phone';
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
  | 'INVALID'
  | 'PHONE_INVALID'
  | 'ENTITY_NOT_ALLOWED'
  | 'PROSPECT_CLOSED'
  | 'PROSPECTUS_EXISTS'
  | 'CORRECTION_PENDING'
  | 'NO_ACTIVE_PROSPECTUS'
  | 'NOT_PENDING'
  | 'SAME_PERSON';
export type Fail = { ok: false; error: CrmError; earliestOn?: string };
export type Ok<T = object> = { ok: true } & T;
const fail = (error: CrmError, extra: { earliestOn?: string } = {}): Fail => ({ ok: false, error, ...extra });
const nowOf = (ctx: Ctx) => ctx.now ?? new Date();
const run = <T>(ctx: Ctx, work: (tx: Prisma.TransactionClient) => Promise<T>) => withLegalEntities(ctx.db, ctx.legalEntityIds, work);
const text = (s: string | null | undefined) => (s ?? '').trim();
const isDay = (s: string) => /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(s) && addDays(s, 0) === s;

/** Locks the prospect row for this transaction and returns it; null when it is not in scope. */
async function lockProspect(tx: Prisma.TransactionClient, id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  await tx.$queryRaw`SELECT 1 FROM prospects WHERE id = ${id}::uuid FOR UPDATE`;
  return tx.prospect.findUnique({ where: { id } });
}

type Prospect = NonNullable<Awaited<ReturnType<typeof lockProspect>>>;
type Kind = 'STAGE' | 'PIC' | 'LABEL_OVERRIDE' | 'CHECKLIST' | 'PROSPECTUS' | 'DRAFT' | 'ONBOARDED' | 'CONSENT';

const history = (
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
  formConsentVersion?: string;
  formConsentAt?: Date;
};

/** Creates a prospect, or says which one already holds one of its phone numbers. */
export async function createProspect(ctx: Ctx, input: NewProspect): Promise<Ok<{ prospectId: string }> | Fail | { ok: false; duplicateOf: string }> {
  if (!ctx.legalEntityIds.some((id) => id.toLowerCase() === input.legalEntityId.toLowerCase())) return fail('ENTITY_NOT_ALLOWED');
  const fullName = text(input.fullName);
  const city = text(input.city);
  const interest = text(input.packageInterest) || null;
  if (fullName.length < 2 || fullName.length > 120 || city.length < 1 || city.length > 120) return fail('INVALID');
  if (interest !== null && interest.length > 60) return fail('INVALID');
  if (input.phones.length === 0) return fail('PHONE_INVALID');
  const phones = new Map<string, NewProspect['phones'][number]>();
  for (const phone of input.phones) {
    const e164 = toE164(phone.number);
    if (!e164) return fail('PHONE_INVALID');
    if (!phones.has(e164)) phones.set(e164, phone);
  }
  const at = nowOf(ctx);
  const pic = input.picAccountId ?? ctx.actor;
  const duplicate = (tx: Prisma.TransactionClient) =>
    tx.prospectPhone.findFirst({ where: { e164: { in: [...phones.keys()] } }, select: { prospectId: true } });
  try {
    return await run(ctx, async (tx) => {
      const found = await duplicate(tx);
      if (found) return { ok: false as const, duplicateOf: found.prospectId };
      const p = await tx.prospect.create({
        data: {
          legalEntityId: input.legalEntityId.toLowerCase(),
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
          phones: {
            create: [...phones].map(([e164, phone], i) => ({
              legalEntityId: input.legalEntityId.toLowerCase(),
              e164,
              isPrimary: i === 0,
              consent: phone.consent !== undefined,
              consentAt: phone.consent ? at : null,
              consentSource: phone.consent?.source ?? null,
              consentVersion: phone.consent?.version ?? null,
            })),
          },
        },
      });
      await history(tx, p, 'STAGE', ctx.actor, { from: null, to: 'NEW' }, at);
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
  return run(ctx, async (tx) => {
    const p = await lockProspect(tx, prospectId);
    if (!p) return fail('NOT_FOUND');
    if (p.picAccountId === picAccountId) return { ok: true };
    await tx.prospect.update({ where: { id: p.id }, data: { picAccountId } });
    await history(tx, p, 'PIC', ctx.actor, { from: p.picAccountId, to: picAccountId, note: text(note) || null }, nowOf(ctx));
    return { ok: true };
  });
}

export type StageChange = { to: ProspectStage; note?: string; lostReason?: string; agreementSignedOn?: string };

export async function changeStage(ctx: Ctx, prospectId: string, change: StageChange): Promise<Ok | Fail> {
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
    if (text(change.lostReason).length > 500) return fail('INVALID');
    await tx.prospect.update({ where: { id: p.id }, data });
    const note = change.to === 'LOST' ? text(change.lostReason) : text(change.note) || null;
    await history(tx, p, 'STAGE', ctx.actor, { from: p.stage, to: change.to, note }, at);
    return { ok: true };
  });
}

// ---- prospectus handover ----------------------------------------------------------------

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

/** The first handover of a prospectus: ACTIVE at once, and its date is locked from then on. */
export async function recordProspectus(ctx: Ctx, prospectId: string, h: Handover): Promise<Ok<{ handoverId: string }> | Fail> {
  const at = nowOf(ctx);
  if (badHandover(h, wibDate(at))) return fail('INVALID');
  return run(ctx, async (tx) => {
    const p = await lockProspect(tx, prospectId);
    if (!p) return fail('NOT_FOUND');
    if (['WON', 'LOST', 'ONBOARDING'].includes(p.stage)) return fail('PROSPECT_CLOSED');
    const open = await tx.prospectusHandover.findFirst({ where: { prospectId: p.id, status: { in: ['ACTIVE', 'PENDING_CORRECTION'] } } });
    if (open) return fail('PROSPECTUS_EXISTS');
    const row = await tx.prospectusHandover.create({
      data: { prospectId: p.id, legalEntityId: p.legalEntityId, ...h, versionLabel: text(h.versionLabel), receiptRef: text(h.receiptRef), status: 'ACTIVE', recordedBy: ctx.actor, recordedAt: at },
    });
    await history(tx, p, 'PROSPECTUS', ctx.actor, { to: h.handedOn, note: `diserahkan ${h.versionLabel}` }, at);
    return { ok: true, handoverId: row.id };
  });
}

/** A different date or document for the locked handover: a new row that a second person approves. */
export async function requestProspectusCorrection(ctx: Ctx, prospectId: string, h: Handover): Promise<Ok<{ handoverId: string }> | Fail> {
  const at = nowOf(ctx);
  if (badHandover(h, wibDate(at))) return fail('INVALID');
  return run(ctx, async (tx) => {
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
  });
}

/** The second person's decision. The approver must not be whoever asked for the correction. */
export async function decideProspectusCorrection(ctx: Ctx, handoverId: string, approve: boolean): Promise<Ok | Fail> {
  const at = nowOf(ctx);
  return run(ctx, async (tx) => {
    const row = /^[0-9a-f-]{36}$/i.test(handoverId) ? await tx.prospectusHandover.findUnique({ where: { id: handoverId } }) : null;
    if (!row) return fail('NOT_FOUND');
    const p = await lockProspect(tx, row.prospectId);
    const pending = await tx.prospectusHandover.findUnique({ where: { id: handoverId } });
    if (!p || !pending) return fail('NOT_FOUND');
    if (pending.status !== 'PENDING_CORRECTION') return fail('NOT_PENDING');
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
  });
}

// ---- checklist, follow-ups, notes -------------------------------------------------------

export async function setChecklistItem(ctx: Ctx, prospectId: string, item: ChecklistItem, status: ChecklistStatus, note?: string): Promise<Ok | Fail> {
  const at = nowOf(ctx);
  if (text(note).length > 2000) return fail('INVALID');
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
  if (Number.isNaN(f.dueAt.getTime()) || text(f.note).length > 2000) return fail('INVALID');
  return run(ctx, async (tx) => {
    const p = await lockProspect(tx, prospectId);
    if (!p) return fail('NOT_FOUND');
    const row = await tx.prospectFollowUp.create({
      data: { prospectId: p.id, legalEntityId: p.legalEntityId, dueAt: f.dueAt, assignedTo: f.assignedTo ?? ctx.actor, note: text(f.note) || null, createdBy: ctx.actor, createdAt: nowOf(ctx) },
    });
    await refreshNextFollowUp(tx, p.id);
    return { ok: true, followUpId: row.id };
  });
}

export async function completeFollowUp(ctx: Ctx, followUpId: string): Promise<Ok | Fail> {
  return run(ctx, async (tx) => {
    const row = /^[0-9a-f-]{36}$/i.test(followUpId) ? await tx.prospectFollowUp.findUnique({ where: { id: followUpId } }) : null;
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
  if (clean.length < 1 || clean.length > 2000) return fail('INVALID');
  return run(ctx, async (tx) => {
    const p = await lockProspect(tx, prospectId);
    if (!p) return fail('NOT_FOUND');
    const row = await tx.prospectNote.create({ data: { prospectId: p.id, legalEntityId: p.legalEntityId, body: clean, byAccountId: ctx.actor, at: nowOf(ctx) } });
    return { ok: true, noteId: row.id };
  });
}

// ---- consent and purge ------------------------------------------------------------------

async function phoneOf(tx: Prisma.TransactionClient, phoneId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(phoneId)) return null;
  const phone = await tx.prospectPhone.findUnique({ where: { id: phoneId } });
  const p = phone ? await lockProspect(tx, phone.prospectId) : null;
  return phone && p ? { phone, p } : null;
}

/** The person agreed to be contacted on this number (source: where it was given, version: of the text they saw). */
export async function setPhoneConsent(ctx: Ctx, phoneId: string, c: { source: string; version: string }): Promise<Ok | Fail> {
  if (text(c.source).length < 1 || text(c.version).length < 1) return fail('INVALID');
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

export async function withdrawConsent(ctx: Ctx, phoneId: string): Promise<Ok | Fail> {
  const at = nowOf(ctx);
  return run(ctx, async (tx) => {
    const found = await phoneOf(tx, phoneId);
    if (!found) return fail('NOT_FOUND');
    await tx.prospectPhone.update({ where: { id: phoneId }, data: { consent: false, withdrawnAt: at } });
    await history(tx, found.p, 'CONSENT', ctx.actor, { from: found.phone.consent ? 'GIVEN' : 'NONE', to: 'WITHDRAWN', note: found.phone.e164 }, at);
    return { ok: true };
  });
}

/** D8, on request: the prospect and everything under it are deleted at once, history included. */
export async function requestPurge(ctx: Ctx, prospectId: string): Promise<Ok | Fail> {
  return run(ctx, async (tx) => {
    const p = await lockProspect(tx, prospectId);
    if (!p) return fail('NOT_FOUND');
    await tx.prospect.delete({ where: { id: p.id } });
    return { ok: true };
  });
}
