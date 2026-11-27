// AI-30: the changes a person makes to the content calendar. A post cites approved claims only and
// every number in it comes from a cited claim: checked here on submit and again on approve (a claim
// withdrawn in between blocks the approval), and by the database trigger content_cites_approved.
// The person who submits is never the one who approves, unless the draft is the agent's (no person
// wrote it, so any manager may decide it). Nothing here publishes: TAYANG only records a human act.
import type { PrismaClient } from '@/generated/prisma/client';
import type { Who } from '@/lib/agents/control';
import type { TeamAccess } from '@/lib/agents/rules';
import { logWork } from '@/lib/agents/spend';
import { breaksHouseRules } from '@/lib/agents/text';
import { isDay, mayDecideClaim, mayWriteClaim } from '@/lib/claims/rules';

import type { ContentDone, ContentError } from './labels';
import { checksPass, contentChecks, withBriefRule, type CitedClaim } from './rules';

export type ContentResult = { ok: true; done: ContentDone; id: string } | { ok: false; error: ContentError };
const fail = (error: ContentError): ContentResult => ({ ok: false, error });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const CHANNELS = ['INSTAGRAM', 'FACEBOOK', 'TIKTOK', 'WHATSAPP_STATUS', 'WEBSITE', 'LAINNYA'] as const;
export const FORMATS = ['POSTINGAN', 'KARUSEL', 'ARTIKEL'] as const;
export const TOPICS = ['EDUKASI_AIR', 'LAYANAN_DEPOT', 'PROSES_KEMITRAAN', 'KABAR_HYDROMART'] as const;

export type ContentInput = {
  scheduledOn: string;
  channel: string;
  format: string;
  topic: string;
  title: string;
  body: string;
  visualBrief: string;
  claimIds: string[];
};

const has = (list: readonly string[], v: string) => list.includes(v);

function inputProblem(i: ContentInput): ContentError | null {
  if (!isDay(i.scheduledOn)) return 'BAD_DAY';
  if (!has(CHANNELS, i.channel) || !has(FORMATS, i.format) || !has(TOPICS, i.topic)) return 'BAD_FIELDS';
  if (i.title.length < 1 || i.title.length > 100 || i.body.length < 1 || i.body.length > 2000 || withBriefRule(i.visualBrief).length > 300 || breaksHouseRules(i.visualBrief)) return 'BAD_FIELDS';
  if (i.claimIds.length > 20 || i.claimIds.some((c) => !UUID.test(c))) return 'BAD_FIELDS';
  return null;
}

/** The first thing wrong with a post's wording, numbers or citations, as the code of the screen. */
export function citationProblem(item: { title: string; body: string; scheduledOn: string; topic: string }, cited: readonly CitedClaim[]): ContentError | null {
  const c = contentChecks(item, cited);
  if (checksPass(c)) return null;
  if (!c.wording) return 'BAD_WORDING';
  if (!c.claims) return cited.length === 0 ? 'NO_CLAIM' : 'CLAIM_NOT_VALID';
  return 'STRAY_NUMBER';
}

const loadItem = (db: Pick<PrismaClient, 'contentItem'>, id: string) => db.contentItem.findUnique({ where: { id }, include: { claims: { include: { claim: true } } } });
const citedOf = (item: NonNullable<Awaited<ReturnType<typeof loadItem>>>): CitedClaim[] =>
  item.claims.map(({ claim: c }) => ({ id: c.id, text: c.text, status: c.status, validFrom: c.validFrom, validTo: c.validTo }));

/** A new post written by a person, a draft. */
export async function createContent(db: PrismaClient, who: Who, access: TeamAccess, input: ContentInput): Promise<ContentResult> {
  if (!mayWriteClaim(access)) return fail('NOT_ALLOWED');
  const problem = inputProblem(input);
  if (problem) return fail(problem);
  const row = await db.contentItem.create({
    data: {
      scheduledOn: input.scheduledOn,
      channel: input.channel as never,
      format: input.format as never,
      topic: input.topic as never,
      title: input.title,
      body: input.body,
      visualBrief: withBriefRule(input.visualBrief),
      author: 'PERSON',
      createdBy: who.sub,
      claims: { create: [...new Set(input.claimIds)].map((claimId) => ({ claimId })) },
    },
  });
  return { ok: true, done: 'CREATED', id: row.id };
}

/** A draft or a rejected post is edited in place; anything submitted keeps its words. */
export async function updateContent(db: PrismaClient, access: TeamAccess, id: string, input: ContentInput): Promise<ContentResult> {
  if (!mayWriteClaim(access)) return fail('NOT_ALLOWED');
  const problem = inputProblem(input);
  if (problem) return fail(problem);
  if (!UUID.test(id)) return fail('NO_ITEM');
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM content_items WHERE id = ${id}::uuid FOR UPDATE`;
    const item = await tx.contentItem.findUnique({ where: { id }, select: { status: true } });
    if (!item) return fail('NO_ITEM');
    if (item.status !== 'DRAFT' && item.status !== 'REJECTED') return fail('WRONG_STATE');
    await tx.contentItem.update({
      where: { id },
      data: { scheduledOn: input.scheduledOn, channel: input.channel as never, format: input.format as never, topic: input.topic as never, title: input.title, body: input.body, visualBrief: withBriefRule(input.visualBrief) },
    });
    await tx.contentClaim.deleteMany({ where: { contentId: id } });
    await tx.contentClaim.createMany({ data: [...new Set(input.claimIds)].map((claimId) => ({ contentId: id, claimId })) });
    return { ok: true, done: 'SAVED', id } as const;
  });
}

/** "Ajukan": the checks run, then the post is PENDING and appears in the inbox. */
export async function submitContent(db: PrismaClient, access: TeamAccess, id: string, now: Date = new Date()): Promise<ContentResult> {
  if (!mayWriteClaim(access)) return fail('NOT_ALLOWED');
  if (!UUID.test(id)) return fail('NO_ITEM');
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM content_items WHERE id = ${id}::uuid FOR UPDATE`;
    const item = await loadItem(tx, id);
    if (!item) return fail('NO_ITEM');
    if (item.status !== 'DRAFT' && item.status !== 'REJECTED') return fail('WRONG_STATE');
    const problem = citationProblem(item, citedOf(item));
    if (problem) return fail(problem);
    await tx.contentItem.update({ where: { id }, data: { status: 'PENDING', submittedAt: now, decidedBy: null, decidedAt: null, rejectNote: null } });
    return { ok: true, done: 'SUBMITTED', id } as const;
  });
}

/** Approve or reject: aiTeamManage only, never the writer of a person's own draft. Approving checks everything again. */
export async function decideContent(db: PrismaClient, who: Who, access: TeamAccess, id: string, decision: 'APPROVED' | 'REJECTED', noteRaw: string, now: Date = new Date()): Promise<ContentResult> {
  if (!mayDecideClaim(access)) return fail('NOT_ALLOWED');
  if (!UUID.test(id)) return fail('NO_ITEM');
  const note = noteRaw.trim();
  if (decision === 'REJECTED' && (note.length < 1 || note.length > 300)) return fail('NOTE_REQUIRED');
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM content_items WHERE id = ${id}::uuid FOR UPDATE`;
    const item = await loadItem(tx, id);
    if (!item) return fail('NO_ITEM');
    if (item.status !== 'PENDING') return fail('WRONG_STATE');
    if (item.createdBy === who.sub) return fail('SAME_PERSON');
    if (decision === 'APPROVED') {
      const problem = citationProblem(item, citedOf(item));
      if (problem) return fail(problem);
    }
    await tx.contentItem.update({ where: { id }, data: { status: decision, decidedBy: who.sub, decidedAt: now, rejectNote: decision === 'REJECTED' ? note : null } });
    await logWork(tx, { agentId: 'konten', kind: decision === 'APPROVED' ? 'CONTENT_APPROVED' : 'CONTENT_REJECTED', summary: `content=${id}`, outcome: 'DONE', at: now });
    return { ok: true, done: decision, id } as const;
  });
}

/** "Tandai sudah tayang": a record of a post made by hand on the channel, only from APPROVED. */
export async function markTayang(db: PrismaClient, access: TeamAccess, id: string, day: string, urlRaw: string): Promise<ContentResult> {
  if (!mayWriteClaim(access)) return fail('NOT_ALLOWED');
  if (!UUID.test(id)) return fail('NO_ITEM');
  if (!isDay(day)) return fail('BAD_DAY');
  const url = urlRaw.trim();
  if (url && (!url.startsWith('https://') || url.length > 300)) return fail('BAD_URL');
  const { count } = await db.contentItem.updateMany({ where: { id, status: 'APPROVED' }, data: { status: 'TAYANG', tayangOn: day, tayangUrl: url || null } });
  return count === 1 ? { ok: true, done: 'TAYANG', id } : fail('WRONG_STATE');
}
