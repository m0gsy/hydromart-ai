// AI-24a: the templates of quotes and proposals (the sentence bank). The same road as a site page (AI-15): the writer
// saves and submits, a second aiTeamManage person approves, and approving a template retires the one it replaces.
// The cited claims are derived from the CLAIM and FIGURE blocks in the SAME transaction as the status change; the
// database trigger quote_cites_valid holds the same. Nothing here is read by an agent, and no LLM is imported (isolation test).
import type { PrismaClient } from '@/generated/prisma/client';
import type { Who } from '@/lib/agents/control';
import type { TeamAccess } from '@/lib/agents/rules';
import { liveClaims } from '@/lib/claims/read';
import { mayDecideClaim, mayWriteClaim } from '@/lib/claims/rules';
import { breaksContentRules } from '@/lib/content/rules';
import { wibDate } from '@/lib/read/format';
import { blockRefs, parseBlocks, typedTexts } from '@/site/blocks';
import type { SiteCited } from '@/lib/site/rules';

import { docsConfig, quotesEnabled } from './config';
import type { DocDone, DocError } from './labels';
import { KIND_TEXT } from './labels';
import { isTemplateKind, nextNumber, templateBlocks, templateChecks, templateToken, TEMPLATE_TITLE_MAX } from './rules';

export type DocResult = { ok: true; done: DocDone; id: string } | { ok: false; error: DocError };
const fail = (error: DocError): DocResult => ({ ok: false, error });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NOTE_MAX = 300;

type Row = NonNullable<Awaited<ReturnType<typeof loadTemplate>>>;
const loadTemplate = (db: Pick<PrismaClient, 'quoteTemplate'>, id: string) => db.quoteTemplate.findUnique({ where: { id }, include: { claims: { include: { claim: true } } } });
const citedOf = (v: Row): SiteCited[] => v.claims.map(({ claim: c }) => ({ id: c.id, text: c.text, status: c.status, validFrom: c.validFrom, validTo: c.validTo, figureKey: c.figureKey }));
const lock = (tx: Pick<PrismaClient, '$queryRaw'>, id: string) => tx.$queryRaw`SELECT id FROM quote_templates WHERE id = ${id}::uuid FOR UPDATE`;

/** The database refuses what the checks missed (a claim withdrawn a moment ago): the same answer as a failed check. */
async function guard(run: () => Promise<DocResult>): Promise<DocResult> {
  try {
    return await run();
  } catch (e) {
    if (e instanceof Error && /a quote template (cites a claim that is not approved and valid today|shows a claim or figure it does not cite|cites a claim without a legal clearance)/.test(e.message)) {
      return fail(/legal clearance/.test(e.message) ? 'NOT_CLEARED' : 'CLAIM_NOT_VALID');
    }
    throw e;
  }
}

/** A new DRAFT template of a kind, a copy of its newest template. Only one unfinished template per kind. */
export async function startTemplate(db: PrismaClient, who: Who, access: TeamAccess, kind: string): Promise<DocResult> {
  if (!quotesEnabled()) return fail('OFF');
  if (!mayWriteClaim(access)) return fail('NOT_ALLOWED');
  if (!isTemplateKind(kind) || (kind === 'UPSELL' && !docsConfig().upsell)) return fail('BAD_KIND');
  try {
    return await db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`quote_templates:${kind}`}))`;
      if (await tx.quoteTemplate.findFirst({ where: { kind, status: { in: ['DRAFT', 'PENDING'] } }, select: { id: true } })) return fail('OPEN_TEMPLATE');
      const all = await tx.quoteTemplate.findMany({ where: { kind }, orderBy: { number: 'desc' }, select: { number: true, title: true, blocks: true } });
      const number = nextNumber(all.map((t) => t.number));
      const from = all[0];
      const row = await tx.quoteTemplate.create({
        data: { kind, number, title: from?.title ?? KIND_TEXT[kind]!, blocks: (from?.blocks ?? []) as never, createdBy: who.sub, lastEditedBy: who.sub },
      });
      return { ok: true, done: 'CREATED', id: row.id } as const;
    });
  } catch (e) {
    // The unique (kind, number): a second start that lost the race.
    if (e instanceof Error && /Unique constraint/.test(e.message)) return fail('OPEN_TEMPLATE');
    throw e;
  }
}

/** A draft is edited in place; anything submitted keeps its words. The wording is checked now, the numbers on submit. */
export async function saveTemplate(db: PrismaClient, who: Who, access: TeamAccess, id: string, input: { title: string; blocks: unknown }): Promise<DocResult> {
  if (!quotesEnabled()) return fail('OFF');
  if (!mayWriteClaim(access)) return fail('NOT_ALLOWED');
  if (!UUID.test(id)) return fail('NO_VERSION');
  const title = input.title.trim();
  if (title.length < 1 || title.length > TEMPLATE_TITLE_MAX) return fail('BAD_FIELDS');
  const blocks = templateBlocks(input.blocks);
  if (!blocks) return fail('BAD_BLOCKS');
  if ([title, ...typedTexts(blocks)].some(breaksContentRules)) return fail('BAD_WORDING');
  return db.$transaction(async (tx) => {
    await lock(tx, id);
    const v = await tx.quoteTemplate.findUnique({ where: { id }, select: { status: true } });
    if (!v) return fail('NO_VERSION');
    if (v.status !== 'DRAFT') return fail('WRONG_STATE');
    await tx.quoteTemplate.update({ where: { id }, data: { title, blocks: blocks as never, lastEditedBy: who.sub } });
    return { ok: true, done: 'SAVED', id } as const;
  });
}

/** The cited claims the blocks resolve to on a day: by id, and by figure key to the one claim holding it. */
async function resolveCited(db: Pick<PrismaClient, 'claim'>, refs: ReturnType<typeof blockRefs>, day: string): Promise<{ ok: true; cited: SiteCited[] } | { ok: false; error: DocError }> {
  const byId = refs.claimIds.length ? await liveClaims(db, { day, legal: 'ANY', ids: refs.claimIds }) : [];
  if (byId.length !== refs.claimIds.length) return { ok: false, error: 'CLAIM_NOT_VALID' };
  const byKey = refs.figureKeys.length ? await liveClaims(db, { day, legal: 'ANY', figureKeys: refs.figureKeys }) : [];
  if (new Set(byKey.map((c) => c.figureKey)).size !== refs.figureKeys.length) return { ok: false, error: 'FIGURE_UNRESOLVED' };
  const all = new Map([...byId, ...byKey].map((c) => [c.id, c]));
  return { ok: true, cited: [...all.values()].map((c) => ({ id: c.id, text: c.text, status: 'APPROVED' as const, validFrom: c.validFrom, validTo: c.validTo, figureKey: c.figureKey })) };
}

/** "Ajukan": the blocks are checked strictly, the citations are written, and only then the status moves, all in one transaction. */
export async function submitTemplate(db: PrismaClient, who: Who, access: TeamAccess, id: string, now: Date = new Date()): Promise<DocResult> {
  if (!quotesEnabled()) return fail('OFF');
  if (!mayWriteClaim(access)) return fail('NOT_ALLOWED');
  if (!UUID.test(id)) return fail('NO_VERSION');
  return guard(() =>
    db.$transaction(async (tx) => {
      await lock(tx, id);
      const v = await tx.quoteTemplate.findUnique({ where: { id } });
      if (!v) return fail('NO_VERSION');
      if (v.status !== 'DRAFT') return fail('WRONG_STATE');
      const parsed = parseBlocks(v.blocks);
      const blocks = parsed.ok ? templateBlocks(parsed.blocks) : null;
      if (!blocks || blocks.length === 0) return fail('BAD_BLOCKS');
      const day = wibDate(now);
      const r = await resolveCited(tx, blockRefs(blocks), day);
      if (!r.ok) return fail(r.error);
      const c = templateChecks({ title: v.title, blocks }, r.cited, day);
      if (!c.wording) return fail('BAD_WORDING');
      if (!c.numbers) return fail('STRAY_NUMBER');
      if (!c.claims) return fail('CLAIM_NOT_VALID');
      await tx.quoteTemplateClaim.deleteMany({ where: { templateId: id } });
      await tx.quoteTemplateClaim.createMany({ data: r.cited.map((x) => ({ templateId: id, claimId: x.id })) });
      await tx.quoteTemplate.update({ where: { id }, data: { status: 'PENDING', submittedAt: now, submittedBy: who.sub, rejectNote: null } });
      return { ok: true, done: 'SUBMITTED', id } as const;
    }),
  );
}

/**
 * Approve or reject: aiTeamManage only, never the one who wrote, submitted or last edited it. Approving checks everything
 * again, needs the legal clearance of every legal-required claim, and retires the template it replaces. A rejection is
 * a return to DRAFT with the note.
 */
export async function decideTemplate(db: PrismaClient, who: Who, access: TeamAccess, id: string, decision: 'APPROVED' | 'REJECTED', noteRaw: string, token: string, now: Date = new Date()): Promise<DocResult> {
  if (!quotesEnabled()) return fail('OFF');
  if (!mayDecideClaim(access)) return fail('NOT_ALLOWED');
  if (!UUID.test(id)) return fail('NO_VERSION');
  const note = noteRaw.trim();
  if (decision === 'REJECTED' && (note.length < 1 || note.length > NOTE_MAX)) return fail('NOTE_REQUIRED');
  return guard(() =>
    db.$transaction(async (tx) => {
      await lock(tx, id);
      const v = await loadTemplate(tx, id);
      if (!v) return fail('NO_VERSION');
      if (v.status !== 'PENDING') return fail('WRONG_STATE');
      if (decision === 'REJECTED') {
        await tx.quoteTemplate.update({ where: { id }, data: { status: 'DRAFT', rejectNote: note } });
        return { ok: true, done: 'REJECTED', id } as const;
      }
      if ([v.createdBy, v.submittedBy, v.lastEditedBy].includes(who.sub)) return fail('SAME_PERSON');
      const cited = citedOf(v);
      if (templateToken({ title: v.title, blocks: v.blocks as never, status: v.status, submittedAt: v.submittedAt }, cited) !== token) return fail('STALE');
      const parsed = parseBlocks(v.blocks);
      const blocks = parsed.ok ? templateBlocks(parsed.blocks) : null;
      if (!blocks) return fail('BAD_BLOCKS');
      const day = wibDate(now);
      const c = templateChecks({ title: v.title, blocks }, cited, day);
      if (!c.wording) return fail('BAD_WORDING');
      if (!c.numbers) return fail('STRAY_NUMBER');
      if (!c.claims) return fail('CLAIM_NOT_VALID');
      // A cited claim that needs a legal review (finance, partnership, any official figure) must be CLEARED today.
      if (cited.length > 0 && (await liveClaims(tx, { day, legal: 'CLEARED', ids: cited.map((x) => x.id) })).length !== cited.length) return fail('NOT_CLEARED');
      await tx.quoteTemplate.updateMany({ where: { kind: v.kind, status: 'APPROVED' }, data: { status: 'RETIRED', retiredAt: now } });
      await tx.quoteTemplate.update({ where: { id }, data: { status: 'APPROVED', approvedBy: who.sub, approvedAt: now } });
      return { ok: true, done: 'APPROVED', id } as const;
    }),
  );
}

/** "Pensiunkan": a draft is discarded or an approved template is retired (quotes already sent keep their own snapshot). aiTeamManage only. */
export async function retireTemplate(db: PrismaClient, access: TeamAccess, id: string, now: Date = new Date()): Promise<DocResult> {
  if (!quotesEnabled()) return fail('OFF');
  if (!mayDecideClaim(access)) return fail('NOT_ALLOWED');
  if (!UUID.test(id)) return fail('NO_VERSION');
  return db.$transaction(async (tx) => {
    await lock(tx, id);
    const v = await tx.quoteTemplate.findUnique({ where: { id }, select: { status: true } });
    if (!v) return fail('NO_VERSION');
    if (v.status !== 'DRAFT' && v.status !== 'APPROVED') return fail('WRONG_STATE');
    await tx.quoteTemplate.update({ where: { id }, data: { status: 'RETIRED', retiredAt: now } });
    return { ok: true, done: 'RETIRED', id } as const;
  });
}

/** AI-28: the two offers the owner may write, as DRAFT headings only (no claim, nothing approved). Once, while the kind has no template. */
export const UPSELL_SEEDS = ['Tambah depot', 'Paket tambahan'] as const;
export async function seedUpsellTemplates(db: PrismaClient, who: Who, access: TeamAccess): Promise<DocResult> {
  if (!quotesEnabled() || !docsConfig().upsell) return fail('OFF');
  if (!mayWriteClaim(access)) return fail('NOT_ALLOWED');
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'quote_templates:UPSELL'}))`;
    if (await tx.quoteTemplate.findFirst({ where: { kind: 'UPSELL' }, select: { id: true } })) return fail('OPEN_TEMPLATE');
    let first = '';
    for (const [i, title] of UPSELL_SEEDS.entries()) {
      const row = await tx.quoteTemplate.create({ data: { kind: 'UPSELL', number: i + 1, title, blocks: [{ type: 'HEADING', level: 2, text: title }] as never, createdBy: who.sub, lastEditedBy: who.sub } });
      first ||= row.id;
    }
    return { ok: true, done: 'CREATED', id: first } as const;
  });
}
