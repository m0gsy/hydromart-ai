// AI-24a: the quotes and proposals of one calon mitra, staff side. A draft is made from the one APPROVED template of its
// kind, resolved against today's claims; "Kirim" resolves again INSIDE the send transaction, freezes the result (the
// words of every claim, the claim ids, the prospectus label, a sha256) and writes the history row. In this PR sending is a
// state change only: the public link is AI-24b and WhatsApp AI-24c. Every function runs in one transaction scoped to the
// caller's legal entities (row level security). Nothing here, or in src/lib/docs, may reach an LLM (isolation.test.ts).
import type { Prisma, PrismaClient } from '@/generated/prisma/client';
import { liveClaims, type LiveClaim } from '@/lib/claims/read';
import { LEGAL_REQUIRED } from '@/lib/claims/rules';
import { history, lockProspect, type Ctx } from '@/lib/crm/service';
import { withLegalEntities } from '@/lib/legal-entity-scope';
import { addDays, wibDate } from '@/lib/read/format';
import { blockRefs, parseBlocks } from '@/site/blocks';

import { whyNotEligible } from '@/lib/upsell/eligible';

import { docsConfig, quotesEnabled } from './config';
import type { DocDone, DocError } from './labels';
import { buildSnapshot, defaultValidDays, earliestSignOn, isDocKind, quoteProblem, REASON_MAX, snapshotClaimIds, snapshotHash, templateBlocks, UPSELL, type SnapshotItem } from './rules';

export type QuoteResult = { ok: true; done: DocDone; id: string } | { ok: false; error: DocError; on?: string; labels?: [string, string] };
type Fail = Extract<QuoteResult, { ok: false }>;
const fail = (error: DocError, extra: { on?: string; labels?: [string, string] } = {}): Fail => ({ ok: false, error, ...extra });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SHORT = 8;

type Prepared = { ok: true; items: SnapshotItem[]; handover: { id: string; versionLabel: string; handedOn: string } } | Fail;

/** Everything a draft and a send both check, from the template and the claims of the day. */
async function prepare(
  tx: Prisma.TransactionClient,
  p: { id: string; stage: string },
  template: { blocks: unknown },
  note: string | null,
  validDays: number,
  day: string,
  upsell: boolean,
): Promise<Prepared> {
  const parsed = parseBlocks(template.blocks);
  const blocks = parsed.ok ? templateBlocks(parsed.blocks) : null;
  if (!blocks) return fail('CLAIM_NOT_VALID');
  const refs = blockRefs(blocks);
  const byId = refs.claimIds.length ? await liveClaims(tx, { day, legal: 'ANY', ids: refs.claimIds }) : [];
  const byKey = refs.figureKeys.length ? await liveClaims(tx, { day, legal: 'ANY', figureKeys: refs.figureKeys }) : [];
  const claims: LiveClaim[] = [...new Map([...byId, ...byKey].map((c) => [c.id, c])).values()];
  const items = buildSnapshot(blocks, claims);
  if (!items) return fail('CLAIM_NOT_VALID');
  // The words and numbers are the registry's: a legal-required claim must be cleared on the day it is shown.
  const cited = new Set(snapshotClaimIds(items));
  if (claims.some((c) => cited.has(c.id) && LEGAL_REQUIRED(c) && c.legal !== 'CLEARED')) return fail('NOT_CLEARED');
  const handover = await tx.prospectusHandover.findFirst({ where: { prospectId: p.id, status: 'ACTIVE' }, select: { id: true, versionLabel: true, handedOn: true } });
  const problem = quoteProblem({ stage: p.stage, handover, items, note, validDays, today: day, upsell });
  if (problem) return fail(problem.error, { on: problem.on, labels: problem.labels });
  return { ok: true, items, handover: handover! };
}

const frozen = (items: readonly SnapshotItem[], handover: { versionLabel: string; handedOn: string }, note: string | null, validDays: number, day: string) => ({
  snapshot: items as unknown as Prisma.InputJsonValue,
  claimIds: snapshotClaimIds(items),
  snapshotSha256: snapshotHash(items, handover.versionLabel, note),
  prospectusVersionLabel: handover.versionLabel,
  earliestSignOn: earliestSignOn(handover.handedOn),
  validUntil: addDays(day, validDays),
});

export type DraftInput = { prospectId: string; kind: string; simulationId?: string; note?: string; validDays?: number };

/** "Buat penawaran": a DRAFT from the approved template of the kind, with today's numbers frozen for the preview (send resolves again). */
export async function createQuoteDraft(ctx: Ctx, input: DraftInput, upsell = false): Promise<QuoteResult> {
  if (!quotesEnabled() || (upsell && !docsConfig().upsell)) return fail('OFF');
  // AI-28: an UPSELL is made only through the partner list (upsell = true), a QUOTE or PROPOSAL only through the prospect tab.
  if (upsell ? input.kind !== UPSELL : !isDocKind(input.kind)) return fail('BAD_KIND');
  if (!UUID.test(input.prospectId)) return fail('NO_PROSPECT');
  const note = (input.note ?? '').trim() || null;
  const kind = input.kind as 'QUOTE' | 'PROPOSAL' | 'UPSELL'; // checked above
  const at = ctx.now ?? new Date();
  const day = wibDate(at);
  return withLegalEntities(ctx.db, ctx.legalEntityIds, async (tx): Promise<QuoteResult> => {
    const p = await lockProspect(tx, input.prospectId);
    if (!p) return fail('NO_PROSPECT');
    if (upsell && (await whyNotEligible(tx, p.id, at))) return fail('NOT_ELIGIBLE');
    // One open draft per partner: a second press (or a send that failed) reuses it. The prospect lock above makes two clicks end with one row.
    if (upsell) {
      const open = await tx.quote.findFirst({ where: { prospectId: p.id, kind: 'UPSELL', status: 'DRAFT' }, select: { id: true } });
      if (open) return { ok: true, done: 'DRAFTED', id: open.id };
    }
    const template = await tx.quoteTemplate.findFirst({ where: { kind, status: 'APPROVED' } });
    if (!template) return fail('NO_TEMPLATE');
    const sim = input.simulationId ? input.simulationId : null;
    if (sim !== null && (!UUID.test(sim) || !(await tx.prospectSimulation.findFirst({ where: { id: sim, prospectId: p.id }, select: { id: true } })))) return fail('NO_SIMULATION');
    const settings = await tx.docSettings.findUnique({ where: { legalEntityId: p.legalEntityId }, select: { quoteValidDays: true } });
    const validDays = input.validDays ?? defaultValidDays(settings?.quoteValidDays);
    const r = await prepare(tx, p, template, note, validDays, day, upsell);
    if (!r.ok) return r;
    const row = await tx.quote.create({
      data: {
        prospectId: p.id,
        legalEntityId: p.legalEntityId,
        kind,
        templateId: template.id,
        templateNumber: template.number,
        handoverId: r.handover.id,
        simulationId: sim,
        note,
        createdBy: ctx.actor,
        createdAt: at,
        ...frozen(r.items, r.handover, note, validDays, day),
      },
    });
    return { ok: true, done: 'DRAFTED', id: row.id };
  });
}

/**
 * "Kirim": resolves the template again against today's claims and the ACTIVE handover, then freezes the snapshot, the
 * citations, the hash and both days, in the same transaction as the status change and the history row.
 */
export async function sendQuote(ctx: Ctx, id: string, validDays: number): Promise<QuoteResult> {
  if (!quotesEnabled()) return fail('OFF');
  if (!UUID.test(id)) return fail('NO_QUOTE');
  const at = ctx.now ?? new Date();
  const day = wibDate(at);
  return withLegalEntities(ctx.db, ctx.legalEntityIds, async (tx): Promise<QuoteResult> => {
    const found = await tx.quote.findUnique({ where: { id }, select: { prospectId: true } });
    if (!found) return fail('NO_QUOTE');
    const p = await lockProspect(tx, found.prospectId);
    if (!p) return fail('NO_PROSPECT');
    await tx.$queryRaw`SELECT id FROM quotes WHERE id = ${id}::uuid FOR UPDATE`;
    const q = await tx.quote.findUnique({ where: { id }, include: { template: true } });
    if (!q) return fail('NO_QUOTE');
    if (q.status !== 'DRAFT') return fail('WRONG_STATE');
    if (q.template.status !== 'APPROVED') return fail('NO_TEMPLATE');
    const upsell = q.kind === UPSELL;
    if (upsell && !docsConfig().upsell) return fail('OFF');
    // The offer is checked again now: a hold, an unpaid bill or a STOP may have come since the draft.
    if (upsell && (await whyNotEligible(tx, p.id, at))) return fail('NOT_ELIGIBLE');
    const r = await prepare(tx, p, q.template, q.note, validDays, day, upsell);
    if (!r.ok) return r;
    const data = { ...frozen(r.items, r.handover, q.note, validDays, day), handoverId: r.handover.id };
    await tx.quote.update({ where: { id }, data: { ...data, status: 'SENT', sentAt: at, sentBy: ctx.actor, sentVia: 'LINK' } });
    // The note of the row is the document's short id and hash, never its text.
    await history(tx, p, 'QUOTE', ctx.actor, { to: 'SENT', note: `${id.slice(0, SHORT)} ${data.snapshotSha256.slice(0, 12)}` }, at);
    return { ok: true, done: 'SENT', id };
  });
}

/** "Tarik penawaran": a reason is required; a sent or accepted quote leaves a history row. */
export async function withdrawQuote(ctx: Ctx, id: string, reasonRaw: string): Promise<QuoteResult> {
  if (!quotesEnabled()) return fail('OFF');
  if (!UUID.test(id)) return fail('NO_QUOTE');
  const reason = reasonRaw.trim();
  if (reason.length < 1 || reason.length > REASON_MAX) return fail('NOTE_REQUIRED');
  const at = ctx.now ?? new Date();
  return withLegalEntities(ctx.db, ctx.legalEntityIds, async (tx): Promise<QuoteResult> => {
    const found = await tx.quote.findUnique({ where: { id }, select: { prospectId: true } });
    if (!found) return fail('NO_QUOTE');
    const p = await lockProspect(tx, found.prospectId);
    if (!p) return fail('NO_PROSPECT');
    await tx.$queryRaw`SELECT id FROM quotes WHERE id = ${id}::uuid FOR UPDATE`;
    const q = await tx.quote.findUnique({ where: { id }, select: { status: true, snapshotSha256: true } });
    if (!q) return fail('NO_QUOTE');
    if (q.status !== 'DRAFT' && q.status !== 'SENT' && q.status !== 'ACCEPTED') return fail('WRONG_STATE');
    await tx.quote.update({ where: { id }, data: { status: 'WITHDRAWN', withdrawnAt: at, withdrawnBy: ctx.actor, withdrawReason: reason } });
    if (q.status !== 'DRAFT') await history(tx, p, 'QUOTE', ctx.actor, { from: q.status, to: 'WITHDRAWN', note: `${id.slice(0, SHORT)} ${q.snapshotSha256.slice(0, 12)}` }, at);
    return { ok: true, done: 'WITHDRAWN', id };
  });
}

export type QuoteRow = Awaited<ReturnType<typeof listQuotes>>[number];

/** The quotes of a prospect, newest first. */
export async function listQuotes(db: PrismaClient, entityIds: readonly string[], prospectId: string) {
  if (!UUID.test(prospectId)) return [];
  return withLegalEntities(db, entityIds, (tx) => tx.quote.findMany({ where: { prospectId }, orderBy: { createdAt: 'desc' }, take: 50 }));
}
