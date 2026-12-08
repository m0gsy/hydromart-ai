// AI-15 (PR-S2): the changes a person makes to the pages of the public site. A page may carry only the claims the
// registry approved: on submit the service derives site_version_claims from the CLAIM and FIGURE blocks in the SAME
// transaction as the status change (a FIGURE key resolves to the claim valid that day); on approve everything is
// checked again; the database trigger site_cites_valid holds the same. Nothing here is read by an agent.
import type { PrismaClient } from '@/generated/prisma/client';
import type { Who } from '@/lib/agents/control';
import type { TeamAccess } from '@/lib/agents/rules';
import { mayDecideClaim, mayWriteClaim } from '@/lib/claims/rules';
import { liveClaims } from '@/lib/claims/read';
import { breaksContentRules } from '@/lib/content/rules';
import { wibDate } from '@/lib/read/format';
import { blockRefs, parseBlocks } from '@/site/blocks';

import type { SiteDone, SiteError } from './labels';
import { draftBlocks, FIELD_LIMITS, siteChecks, siteVersionToken, wordsOf, type SiteCited } from './rules';

export type SiteResult = { ok: true; done: SiteDone; id: string } | { ok: false; error: SiteError };
const fail = (error: SiteError): SiteResult => ({ ok: false, error });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type SiteInput = { title: string; metaTitle: string; metaDescription: string; blocks: unknown };

const inField = (s: string, max: number) => s.length >= 1 && s.length <= max;
const OPEN = ['DRAFT', 'REJECTED', 'PENDING', 'APPROVED'] as const;

type Row = NonNullable<Awaited<ReturnType<typeof loadVersion>>>;
const loadVersion = (db: Pick<PrismaClient, 'sitePageVersion'>, id: string) => db.sitePageVersion.findUnique({ where: { id }, include: { claims: { include: { claim: true } } } });
const citedOf = (v: Row): SiteCited[] =>
  v.claims.map(({ claim: c }) => ({ id: c.id, text: c.text, status: c.status, validFrom: c.validFrom, validTo: c.validTo, figureKey: c.figureKey }));
const lock = (tx: Pick<PrismaClient, '$queryRaw'>, id: string) => tx.$queryRaw`SELECT id FROM site_page_versions WHERE id = ${id}::uuid FOR UPDATE`;

/** The database refuses what the checks missed (a claim withdrawn a moment ago): that is the same answer as a failed check. */
async function guard(run: () => Promise<SiteResult>): Promise<SiteResult> {
  try {
    return await run();
  } catch (e) {
    // Only the two citation triggers of site_cites_valid are a failed check; any other refusal surfaces as the error it is.
    if (e instanceof Error && /a site version (cites a claim that is not approved and valid today|shows a claim or figure it does not cite|cites a claim without a legal clearance)/.test(e.message)) return fail(/legal clearance/.test(e.message) ? 'NOT_CLEARED' : 'CLAIM_NOT_VALID');
    throw e;
  }
}

/** A new DRAFT version of a page, a copy of its newest version. Only one unfinished version per page. */
export async function startVersion(db: PrismaClient, who: Who, access: TeamAccess, slug: string): Promise<SiteResult> {
  if (!mayWriteClaim(access)) return fail('NOT_ALLOWED');
  try {
    return await startTx(db, who, slug);
  } catch (e) {
    // The partial unique index site_page_versions_one_open: a second unfinished version lost the race.
    if (e instanceof Error && /site_page_versions_one_open|Unique constraint/.test(e.message)) return fail('OPEN_VERSION');
    throw e;
  }
}

const startTx = (db: PrismaClient, who: Who, slug: string): Promise<SiteResult> =>
  db.$transaction(async (tx) => {
    const page = (await tx.$queryRaw<{ id: string }[]>`SELECT id FROM site_pages WHERE slug = ${slug} FOR UPDATE`)[0];
    if (!page) return fail('NO_PAGE');
    if (await tx.sitePageVersion.findFirst({ where: { pageId: page.id, status: { in: [...OPEN] } }, select: { id: true } })) return fail('OPEN_VERSION');
    const from = await tx.sitePageVersion.findFirst({ where: { pageId: page.id }, orderBy: { number: 'desc' } });
    if (!from) return fail('NO_PAGE');
    const row = await tx.sitePageVersion.create({
      data: { pageId: page.id, number: from.number + 1, title: from.title, metaTitle: from.metaTitle, metaDescription: from.metaDescription, blocks: from.blocks as never, createdBy: who.sub, lastEditedBy: who.sub },
    });
    return { ok: true, done: 'CREATED', id: row.id } as const;
  });

/** A draft or a rejected version is edited in place; anything submitted keeps its words. The wording is checked now, the numbers on submit. */
export async function saveVersion(db: PrismaClient, who: Who, access: TeamAccess, id: string, input: SiteInput): Promise<SiteResult> {
  if (!mayWriteClaim(access)) return fail('NOT_ALLOWED');
  if (!UUID.test(id)) return fail('NO_VERSION');
  const title = input.title.trim();
  const metaTitle = input.metaTitle.trim();
  const metaDescription = input.metaDescription.trim();
  if (!inField(title, FIELD_LIMITS.title) || !inField(metaTitle, FIELD_LIMITS.metaTitle) || !inField(metaDescription, FIELD_LIMITS.metaDescription)) return fail('BAD_FIELDS');
  const blocks = draftBlocks(input.blocks);
  if (!blocks) return fail('BAD_BLOCKS');
  if (wordsOf({ title, metaTitle, metaDescription, blocks }).some(breaksContentRules)) return fail('BAD_WORDING');
  return db.$transaction(async (tx) => {
    await lock(tx, id);
    const v = await tx.sitePageVersion.findUnique({ where: { id }, select: { status: true } });
    if (!v) return fail('NO_VERSION');
    if (v.status !== 'DRAFT' && v.status !== 'REJECTED') return fail('WRONG_STATE');
    await tx.sitePageVersion.update({ where: { id }, data: { title, metaTitle, metaDescription, blocks: blocks as never, lastEditedBy: who.sub } });
    return { ok: true, done: 'SAVED', id } as const;
  });
}

/** The cited claims a version's blocks resolve to on a day: by id, and by figure key to the one claim holding it. Null with the reason when one does not. */
async function resolveCited(db: Pick<PrismaClient, 'claim'>, refs: ReturnType<typeof blockRefs>, day: string): Promise<{ ok: true; cited: SiteCited[] } | { ok: false; error: SiteError }> {
  const byId = refs.claimIds.length ? await liveClaims(db, { day, legal: 'ANY', ids: refs.claimIds }) : [];
  if (byId.length !== refs.claimIds.length) return { ok: false, error: 'CLAIM_NOT_VALID' };
  const byKey = refs.figureKeys.length ? await liveClaims(db, { day, legal: 'ANY', figureKeys: refs.figureKeys }) : [];
  if (new Set(byKey.map((c) => c.figureKey)).size !== refs.figureKeys.length) return { ok: false, error: 'FIGURE_UNRESOLVED' };
  const all = new Map([...byId, ...byKey].map((c) => [c.id, c]));
  return { ok: true, cited: [...all.values()].map((c) => ({ id: c.id, text: c.text, status: 'APPROVED' as const, validFrom: c.validFrom, validTo: c.validTo, figureKey: c.figureKey })) };
}

/** "Ajukan": the blocks are checked strictly, the citations are written, and only then the status moves, all in one transaction. */
export async function submitVersion(db: PrismaClient, who: Who, access: TeamAccess, id: string, now: Date = new Date()): Promise<SiteResult> {
  if (!mayWriteClaim(access)) return fail('NOT_ALLOWED');
  if (!UUID.test(id)) return fail('NO_VERSION');
  return guard(() =>
    db.$transaction(async (tx) => {
      await lock(tx, id);
      const v = await tx.sitePageVersion.findUnique({ where: { id } });
      if (!v) return fail('NO_VERSION');
      if (v.status !== 'DRAFT' && v.status !== 'REJECTED') return fail('WRONG_STATE');
      const parsed = parseBlocks(v.blocks);
      if (!parsed.ok || parsed.blocks.length === 0) return fail('BAD_BLOCKS');
      const words = { title: v.title, metaTitle: v.metaTitle, metaDescription: v.metaDescription, blocks: parsed.blocks };
      const day = wibDate(now);
      const r = await resolveCited(tx, blockRefs(parsed.blocks), day);
      if (!r.ok) return fail(r.error);
      const c = siteChecks(words, r.cited, day);
      if (!c.wording) return fail('BAD_WORDING');
      if (!c.numbers) return fail('STRAY_NUMBER');
      if (!c.claims) return fail('CLAIM_NOT_VALID');
      await tx.siteVersionClaim.deleteMany({ where: { versionId: id } });
      await tx.siteVersionClaim.createMany({ data: r.cited.map((x) => ({ versionId: id, claimId: x.id })) });
      await tx.sitePageVersion.update({ where: { id }, data: { status: 'PENDING', submittedAt: now, submittedBy: who.sub, decidedBy: null, decidedAt: null, rejectNote: null } });
      return { ok: true, done: 'SUBMITTED', id } as const;
    }),
  );
}

/** Approve or reject: aiTeamManage only, never the one who wrote, submitted or last edited it. Approving checks everything again. */
export async function decideVersion(db: PrismaClient, who: Who, access: TeamAccess, id: string, decision: 'APPROVED' | 'REJECTED', noteRaw: string, token: string, now: Date = new Date()): Promise<SiteResult> {
  if (!mayDecideClaim(access)) return fail('NOT_ALLOWED');
  if (!UUID.test(id)) return fail('NO_VERSION');
  const note = noteRaw.trim();
  if (decision === 'REJECTED' && !inField(note, FIELD_LIMITS.note)) return fail('NOTE_REQUIRED');
  return guard(() =>
    db.$transaction(async (tx) => {
      await lock(tx, id);
      const v = await loadVersion(tx, id);
      if (!v) return fail('NO_VERSION');
      if (v.status !== 'PENDING') return fail('WRONG_STATE');
      if (decision === 'APPROVED') {
        if ([v.createdBy, v.submittedBy, v.lastEditedBy].includes(who.sub)) return fail('SAME_PERSON');
        const cited = citedOf(v);
        if (siteVersionToken(v as never, cited) !== token) return fail('STALE');
        const parsed = parseBlocks(v.blocks);
        if (!parsed.ok) return fail('BAD_BLOCKS');
        const c = siteChecks({ ...v, blocks: parsed.blocks }, cited, wibDate(now));
        if (!c.wording) return fail('BAD_WORDING');
        if (!c.numbers) return fail('STRAY_NUMBER');
        if (!c.claims) return fail('CLAIM_NOT_VALID');
      }
      await tx.sitePageVersion.update({ where: { id }, data: { status: decision, decidedBy: who.sub, decidedAt: now, rejectNote: decision === 'REJECTED' ? note : null } });
      return { ok: true, done: decision, id } as const;
    }),
  );
}

/** "Tayangkan": APPROVED to LIVE, and the page's previous LIVE version to RETIRED, in one transaction. Every claim must still be valid and legal-cleared. */
export async function publishVersion(db: PrismaClient, who: Who, access: TeamAccess, id: string, now: Date = new Date()): Promise<SiteResult> {
  if (!mayDecideClaim(access)) return fail('NOT_ALLOWED');
  if (!UUID.test(id)) return fail('NO_VERSION');
  return guard(() =>
    db.$transaction(async (tx) => {
      const pageId = (await tx.sitePageVersion.findUnique({ where: { id }, select: { pageId: true } }))?.pageId;
      if (!pageId) return fail('NO_VERSION');
      await tx.$queryRaw`SELECT id FROM site_pages WHERE id = ${pageId}::uuid FOR UPDATE`;
      await lock(tx, id);
      const v = await loadVersion(tx, id);
      if (!v) return fail('NO_VERSION');
      if (v.status !== 'APPROVED') return fail('WRONG_STATE');
      const day = wibDate(now);
      const cited = citedOf(v);
      const parsed = parseBlocks(v.blocks);
      if (!parsed.ok || !siteChecks({ ...v, blocks: parsed.blocks }, cited, day).claims) return fail('CLAIM_NOT_VALID');
      // A cited claim that needs a legal review (finance, partnership, any official figure) must be CLEARED today, or have no review and the owner's current site risk acceptance (claim_site_cleared).
      if (cited.length > 0 && (await liveClaims(tx, { day, legal: 'SITE', ids: cited.map((c) => c.id) })).length !== cited.length) return fail('NOT_CLEARED');
      const old = await tx.sitePageVersion.findFirst({ where: { pageId, status: 'LIVE' }, select: { id: true } });
      if (old) await tx.sitePageVersion.update({ where: { id: old.id }, data: { status: 'RETIRED', retiredBy: who.sub, retiredAt: now, retiredNote: `Diganti oleh versi ${v.number}.` } });
      await tx.sitePageVersion.update({ where: { id }, data: { status: 'LIVE', liveFrom: now } });
      return { ok: true, done: 'LIVE', id } as const;
    }),
  );
}

/** "Tarik": a LIVE version is retired with a reason; the page then shows "Segera hadir" (no older version is kept). */
export async function retireVersion(db: PrismaClient, who: Who, access: TeamAccess, id: string, noteRaw: string, now: Date = new Date()): Promise<SiteResult> {
  if (!mayDecideClaim(access)) return fail('NOT_ALLOWED');
  if (!UUID.test(id)) return fail('NO_VERSION');
  const note = noteRaw.trim();
  if (!inField(note, FIELD_LIMITS.note)) return fail('NOTE_REQUIRED');
  return db.$transaction(async (tx) => {
    await lock(tx, id);
    const v = await tx.sitePageVersion.findUnique({ where: { id }, select: { status: true } });
    if (!v) return fail('NO_VERSION');
    if (v.status !== 'LIVE') return fail('WRONG_STATE');
    await tx.sitePageVersion.update({ where: { id }, data: { status: 'RETIRED', retiredBy: who.sub, retiredAt: now, retiredNote: note } });
    return { ok: true, done: 'RETIRED', id } as const;
  });
}

