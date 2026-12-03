// AI-AK8a: the AI's suggestions on a calon mitra. `makeSuggestions` is the daily job (n8n at 07:00 WIB, no signed-in person,
// so it names the legal entities itself: row level security, src/lib/legal-entity-scope.ts); `acceptSuggestion` and
// `dismissSuggestion` are a person's decision, in one transaction with what the decision does. Rules only, no LLM, and
// nothing here reaches one (isolation.test.ts).
import type { Prisma, PrismaClient, ProspectStage, SuggestionKind } from '@/generated/prisma/client';
import { breaksHouseRules } from '@/lib/agents/text';
import { isQueue } from '@/lib/leads/queue';
import { SLA_SOURCES, workingMinutesBetween } from '@/lib/leads/sla';
import { withLegalEntities } from '@/lib/legal-entity-scope';
import { hasPersonalData } from '@/lib/ringkasan/notes';
import { wibDate } from '@/lib/read/format';

import { HORIZON_DAYS, lateCutoff, slaLate } from './board';
import { changePic, createFollowUp, history, lockProspect, type Ctx, type Fail, type Ok } from './service';
import { assignPicWords, inviteMeetingWords, leastLoaded, MAX_DISMISS_NOTE, PLAIN, sendAgreementWords, WITHDRAWN_NOTE, type PicLoad, type Words } from './suggestions';
import { reportEntities } from './weekly';

const OPEN: ProspectStage[] = ['NEW', 'CONTACTED', 'QUALIFIED', 'CONSULTATION', 'PRESENTATION', 'NEGOTIATION'];
const DAY_MS = 86_400_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Wanted = Words & { prospectId: string; kind: SuggestionKind; picAccountId: string | null };
export type MakeResult = { created: number; withdrawn: number };

/** What each rule wants right now in one entity (inside its scope). */
async function wanted(tx: Prisma.TransactionClient, now: Date): Promise<Wanted[]> {
  const today = wibDate(now);
  const out: Wanted[] = [];

  // Rule 1. Candidates: the accounts that are PIC of any calon mitra of this entity (so they belong to it by construction);
  // load = their open calon mitra. ponytail: someone with no calon mitra here yet is not a candidate; hydromart's own list is not per entity.
  const late = (
    await tx.prospect.findMany({
      where: {
        stage: 'NEW',
        source: { in: [...SLA_SOURCES] },
        legacyApplicationId: null,
        formConsentAt: { not: null },
        createdAt: { gte: new Date(now.getTime() - HORIZON_DAYS * DAY_MS), lte: lateCutoff(now) },
      },
      select: { id: true, stage: true, source: true, createdAt: true, legacyApplicationId: true, formConsentAt: true, picAccountId: true },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: 500,
    })
  ).filter((r) => isQueue(r.picAccountId) && slaLate(r, now));
  if (late.length > 0) {
    const all = await tx.prospect.groupBy({ by: ['picAccountId'], _count: { _all: true } });
    const open = new Map((await tx.prospect.groupBy({ by: ['picAccountId'], where: { stage: { in: OPEN } }, _count: { _all: true } })).map((g) => [g.picAccountId, g._count._all]));
    const people: PicLoad[] = all.filter((g) => !isQueue(g.picAccountId)).map((g) => ({ id: g.picAccountId, load: open.get(g.picAccountId) ?? 0 }));
    for (const lead of late) {
      const pic = leastLoaded(people);
      if (!pic) break;
      out.push({ prospectId: lead.id, kind: 'ASSIGN_PIC', picAccountId: pic.id, ...assignPicWords(workingMinutesBetween(lead.createdAt, now), pic.load) });
      pic.load += 1; // the next lead goes to whoever is lightest after this one
    }
  }

  // Rule 2.
  const ready = await tx.prospect.findMany({
    where: {
      stage: { in: ['PRESENTATION', 'NEGOTIATION'] },
      handovers: { some: { status: 'ACTIVE' } },
      checklist: { some: { item: 'FIELD_SURVEY', status: 'VERIFIED' } },
    },
    select: { id: true, handovers: { where: { status: 'ACTIVE' }, select: { handedOn: true }, take: 1 }, checklist: { where: { item: 'FIELD_SURVEY', status: 'VERIFIED' }, select: { verifiedAt: true } } },
    orderBy: { id: 'asc' },
    take: 1000,
  });
  for (const r of ready) {
    const verified = r.checklist[0]?.verifiedAt;
    const words = sendAgreementWords(r.handovers[0]?.handedOn ?? null, verified ? wibDate(verified) : null, today);
    if (words) out.push({ prospectId: r.id, kind: 'SEND_AGREEMENT', picAccountId: null, ...words });
  }
  return out;
}

/**
 * Brings the open suggestions in line with the rules, for every legal entity that has calon mitra. Idempotent: an open
 * suggestion of the same kind is left alone; one whose condition no longer holds is set DIABAIKAN with a note; one a person
 * already decided is not made again. The stored text carries no name (PIC_SLOT): the board fills it in for the viewer.
 */
export async function makeSuggestions(db: PrismaClient, now: Date): Promise<MakeResult> {
  const out: MakeResult = { created: 0, withdrawn: 0 };
  for (const entity of await reportEntities(db)) {
    await withLegalEntities(db, [entity], async (tx) => {
      const want = await wanted(tx, now);
      const key = (r: { prospectId: string; kind: string }) => `${r.prospectId}:${r.kind}`;
      const wantKeys = new Set(want.map(key));
      // INVITE_MEETING is kept by syncInvite (it needs the reader's depots, which this job does not have), so it is not withdrawn here.
      const open = await tx.prospectSuggestion.findMany({ where: { status: 'BARU', kind: { not: 'INVITE_MEETING' } }, select: { id: true, prospectId: true, kind: true } });
      const gone = open.filter((o) => !wantKeys.has(key(o)));
      if (gone.length > 0) {
        const { count } = await tx.prospectSuggestion.updateMany({ where: { id: { in: gone.map((g) => g.id) }, status: 'BARU' }, data: { status: 'DIABAIKAN', decidedAt: now, note: WITHDRAWN_NOTE } });
        out.withdrawn += count;
      }
      const have = new Set([...open.filter((o) => wantKeys.has(key(o))).map(key)]);
      // A person's own decision stands: it is not asked again every morning.
      const decided = want.length === 0 ? [] : await tx.prospectSuggestion.findMany({ where: { prospectId: { in: want.map((w) => w.prospectId) }, status: { not: 'BARU' }, decidedBy: { not: null } }, select: { prospectId: true, kind: true } });
      for (const d of decided) have.add(key(d));
      const fresh = want.filter((w) => !have.has(key(w)));
      if (fresh.length > 0) {
        const { count } = await tx.prospectSuggestion.createMany({
          data: fresh.map((w) => ({ legalEntityId: entity, prospectId: w.prospectId, kind: w.kind, text: w.text, basis: w.basis, picAccountId: w.picAccountId, createdAt: now })),
          skipDuplicates: true,
        });
        out.created += count;
      }
    });
  }
  return out;
}

// ---- a person's decision --------------------------------------------------------------------

/** Today 17:00 WIB: "due today" without being late the moment it is made. */
const dueToday = (now: Date) => new Date(`${wibDate(now)}T17:00:00+07:00`);

/**
 * Terima: the suggestion becomes DITERIMA, a follow-up due today is made for the PIC (through the CRM's own follow-up
 * code), and for ASSIGN_PIC the suggested account is made PIC first (history row kept). All or nothing.
 */
export async function acceptSuggestion(ctx: Ctx, suggestionId: string, activePics: readonly string[]): Promise<Ok<{ followUpId: string }> | Fail> {
  const at = ctx.now ?? new Date();
  if (!UUID.test(suggestionId) || !UUID.test(ctx.actor)) return { ok: false, error: 'INVALID' };
  return withLegalEntities(ctx.db, ctx.legalEntityIds, async (tx): Promise<Ok<{ followUpId: string }> | Fail> => {
    const s = await tx.prospectSuggestion.findUnique({ where: { id: suggestionId } });
    if (!s) return { ok: false, error: 'NOT_FOUND' };
    const p = await lockProspect(tx, s.prospectId);
    if (!p) return { ok: false, error: 'NOT_FOUND' };
    // ponytail: the daily job cannot list the active PICs (its machine account is refused by hydromart), so it may pick an
    // account that has left; this check against the signed-in person's own list is the guard. An empty list fails closed.
    if (s.kind === 'ASSIGN_PIC' && !(s.picAccountId && activePics.some((id) => id.toLowerCase() === s.picAccountId))) return { ok: false, error: 'SUGGESTION_PIC_INACTIVE' };
    // Claimed first: of two people who press at once, one wins.
    const claim = await tx.prospectSuggestion.updateMany({ where: { id: s.id, status: 'BARU' }, data: { status: 'DITERIMA', decidedBy: ctx.actor, decidedAt: at } });
    if (claim.count === 0) return { ok: false, error: 'SUGGESTION_DECIDED' };
    if (s.kind === 'ASSIGN_PIC') {
      // Taken by someone in the meantime: nothing to assign any more.
      if (!isQueue(p.picAccountId) || !s.picAccountId) throw new Taken();
      await changePic(tx, p, ctx.actor, s.picAccountId, 'saran AI diterima', at);
    }
    const assignedTo = s.kind === 'ASSIGN_PIC' && s.picAccountId ? s.picAccountId : isQueue(p.picAccountId) ? ctx.actor : p.picAccountId;
    const followUpId = await createFollowUp(tx, p, ctx.actor, { dueAt: dueToday(at), assignedTo, note: `Saran AI: ${PLAIN[s.kind]}` }, at);
    await tx.prospectSuggestion.update({ where: { id: s.id }, data: { followUpId } });
    await history(tx, p, 'SUGGESTION', ctx.actor, { from: s.kind, to: 'DITERIMA', note: PLAIN[s.kind] }, at);
    return { ok: true, followUpId };
  }).catch((error) => {
    if (!(error instanceof Taken)) throw error;
    // The lead has a PIC already: the card goes now, not at the next 07.00 run (decidedBy stays empty: the system withdrew it).
    return withLegalEntities(ctx.db, ctx.legalEntityIds, (tx) =>
      tx.prospectSuggestion.updateMany({ where: { id: suggestionId, status: 'BARU' }, data: { status: 'DIABAIKAN', decidedAt: at, note: WITHDRAWN_NOTE } }),
    ).then((): Fail => ({ ok: false, error: 'ALREADY_TAKEN' }));
  });
}

class Taken extends Error {}

/** Abaikan: the note is required (1 to 280 letters, the house rules and the personal-data test). */
export async function dismissSuggestion(ctx: Ctx, suggestionId: string, note: string): Promise<Ok | Fail> {
  const clean = note.trim();
  if (clean.length < 1 || clean.length > MAX_DISMISS_NOTE || breaksHouseRules(clean)) return { ok: false, error: 'SUGGESTION_NOTE' };
  if (hasPersonalData(clean)) return { ok: false, error: 'SUGGESTION_PERSONAL' };
  const at = ctx.now ?? new Date();
  if (!UUID.test(suggestionId) || !UUID.test(ctx.actor)) return { ok: false, error: 'INVALID' };
  return withLegalEntities(ctx.db, ctx.legalEntityIds, async (tx): Promise<Ok | Fail> => {
    const s = await tx.prospectSuggestion.findUnique({ where: { id: suggestionId } });
    if (!s) return { ok: false, error: 'NOT_FOUND' };
    const p = await lockProspect(tx, s.prospectId);
    if (!p) return { ok: false, error: 'NOT_FOUND' };
    const { count } = await tx.prospectSuggestion.updateMany({ where: { id: s.id, status: 'BARU' }, data: { status: 'DIABAIKAN', decidedBy: ctx.actor, decidedAt: at, note: clean } });
    if (count === 0) return { ok: false, error: 'SUGGESTION_DECIDED' };
    await history(tx, p, 'SUGGESTION', ctx.actor, { from: s.kind, to: 'DIABAIKAN', note: clean }, at);
    return { ok: true };
  });
}

/** The number on the board's third counter: open suggestions in the reader's entities. */
export async function countOpen(db: PrismaClient, ids: readonly string[]): Promise<number> {
  return withLegalEntities(db, ids, (tx) => tx.prospectSuggestion.count({ where: { status: 'BARU' } }));
}

/**
 * Rule 3: an open calon mitra whose districtCode is the rank-1 kecamatan gets "Undang konsultasi tatap muka". The rank needs
 * the distance to the reader's depots (hydromart gives those to a signed-in person only), so the Calon mitra page calls
 * this after it ranks, not the daily job. Idempotent: one open suggestion per lead, a person's decision stands, and an
 * open one whose lead left the kecamatan (or the rank, or an open stage) is withdrawn like the job does.
 * ponytail: another reader's depot scope can rank another kecamatan first and move these cards; HQ marketing sees every depot.
 */
export async function syncInvite(db: PrismaClient, ids: readonly string[], rank1: { code: string; name: string } | null, now: Date): Promise<MakeResult> {
  const out: MakeResult = { created: 0, withdrawn: 0 };
  await withLegalEntities(db, ids, async (tx) => {
    const leads = rank1 ? await tx.prospect.findMany({ where: { stage: { in: OPEN }, districtCode: rank1.code }, select: { id: true, legalEntityId: true }, orderBy: { id: 'asc' }, take: 1000 }) : [];
    const want = new Set(leads.map((l) => l.id));
    const open = await tx.prospectSuggestion.findMany({ where: { status: 'BARU', kind: 'INVITE_MEETING' }, select: { id: true, prospectId: true } });
    const gone = open.filter((o) => !want.has(o.prospectId));
    if (gone.length > 0) out.withdrawn = (await tx.prospectSuggestion.updateMany({ where: { id: { in: gone.map((g) => g.id) }, status: 'BARU' }, data: { status: 'DIABAIKAN', decidedAt: now, note: WITHDRAWN_NOTE } })).count;
    if (!rank1 || leads.length === 0) return;
    const have = new Set(open.map((o) => o.prospectId));
    for (const d of await tx.prospectSuggestion.findMany({ where: { prospectId: { in: [...want] }, kind: 'INVITE_MEETING', status: { not: 'BARU' }, decidedBy: { not: null } }, select: { prospectId: true } })) have.add(d.prospectId);
    const words = inviteMeetingWords(rank1.name);
    const fresh = leads.filter((l) => !have.has(l.id));
    if (fresh.length > 0) {
      out.created = (await tx.prospectSuggestion.createMany({ data: fresh.map((l) => ({ legalEntityId: l.legalEntityId, prospectId: l.id, kind: 'INVITE_MEETING' as const, text: words.text, basis: words.basis, picAccountId: null, createdAt: now })), skipDuplicates: true })).count;
    }
  });
  return out;
}
