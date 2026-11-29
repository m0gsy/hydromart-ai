/**
 * AI-20c: reading reviews in and drafting a reply for each. Per active location, newest first, until a known
 * review whose Google update time is unchanged (5 pages of 50 at most per run). The reviewer's name and photo are
 * never read. A review with no Google reply and no reply row gets a draft; a reply already on Google marks the
 * review answered elsewhere (no draft); changed text sends its reply back to DRAFT. Counts only in the result and
 * the log: never a review text.
 */
import type { PrismaClient } from '@/generated/prisma/client';
import { queueAgentNotice } from '@/lib/agents/notice';
import type { TeamAccess } from '@/lib/agents/rules';
import { logWork } from '@/lib/agents/spend';
import { mayWriteClaim } from '@/lib/claims/rules';

import type { GbpClient, GbpReviewInfo } from './client';
import { draftReply, type ReplyDraft } from './reply';

export const MAX_PAGES = 5;
export type ReviewCounts = { fetched: number; created: number; changed: number; drafts: number; llm: number; notices: number; failed: number };
type Llm = { entityId: string | null } | null;
const YEAR_MS = 365 * 86_400_000;
/** A review older than this gets no automatic draft (a first sync finds the whole history); a person asks for one. */
export const DRAFT_DAYS = 30;
/** Only a review this fresh is news worth a staff notice. */
export const NOTICE_DAYS = 2;
const within = (at: Date, now: Date, days: number) => at.getTime() >= now.getTime() - days * 86_400_000;

const draftData = (d: ReplyDraft) => ({ body: d.body, author: d.author, model: d.model });

/** Fetches and drafts for every active, verified location. `go` is asked before each page. */
export async function syncReviews(db: PrismaClient, client: GbpClient, opts: { now: Date; today: string; llm: Llm; go?: () => Promise<boolean> }): Promise<ReviewCounts & { lastError: string | null; failedLocations: string[] }> {
  const counts: ReviewCounts = { fetched: 0, created: 0, changed: 0, drafts: 0, llm: 0, notices: 0, failed: 0 };
  let lastError: string | null = null;
  const failedLocations: string[] = [];
  let cost = 0n;
  const agent = await db.agent.findUnique({ where: { id: 'reputasi' } });
  const locations = await db.gbpLocation.findMany({ where: { active: true, verified: true }, orderBy: { createdAt: 'asc' } });
  for (const loc of locations) {
    let page: string | undefined;
    let fresh = 0;
    let stop = false;
    for (let n = 0; n < MAX_PAGES && !stop; n++) {
      if (opts.go && !(await opts.go())) break;
      const res = await client.listReviews(loc.googleName, page).catch((): { ok: false; permanent: boolean; status: number; code: string } => ({ ok: false, permanent: false, status: 0, code: 'NETWORK' }));
      if (!res.ok) {
        counts.failed++;
        lastError = res.code;
        failedLocations.push(loc.id);
        break;
      }
      for (const r of res.data.reviews) {
        counts.fetched++;
        const out = await take(db, loc.id, r, opts, counts);
        if (out === 'same') {
          stop = true;
          break;
        }
        cost += out.cost;
        if (out.fresh && r.rating <= 2 && within(new Date(r.createTime), opts.now, NOTICE_DAYS)) fresh++;
      }
      page = res.data.nextPageToken;
      if (!page) break;
    }
    // One staff notice per location per day, whatever the number of new 1-2 star reviews.
    if (fresh > 0 && agent && (await queueAgentNotice(db, { kind: 'FLAG', agentId: agent.id, agentName: agent.name, bossRole: agent.bossRole, key: `flag:${agent.id}:${loc.id}:${opts.today}` }, opts.now))) counts.notices++;
  }
  if (counts.fetched > 0 || counts.failed > 0) {
    await logWork(db, { agentId: 'reputasi', kind: 'GBP_REVIEWS', summary: `fetched=${counts.fetched} created=${counts.created} changed=${counts.changed} drafts=${counts.drafts} llm=${counts.llm} notices=${counts.notices} failed=${counts.failed}`, outcome: counts.failed > 0 ? 'PARTIAL' : 'DONE', costMicroIdr: cost, at: opts.now });
  }
  return { ...counts, lastError, failedLocations };
}

/** One review as Google gave it: new, changed, or the unchanged one that ends the walk. */
async function take(db: PrismaClient, locationId: string, r: GbpReviewInfo, opts: { now: Date; llm: Llm }, counts: ReviewCounts): Promise<'same' | { fresh: boolean; cost: bigint }> {
  const createdOn = new Date(r.createTime);
  const updatedAt = new Date(r.updateTime);
  if (Number.isNaN(createdOn.getTime()) || Number.isNaN(updatedAt.getTime())) return { fresh: false, cost: 0n };
  const known = await db.gbpReview.findUnique({ where: { googleName: r.name }, include: { reply: true } });
  if (known && known.googleUpdatedAt.getTime() === updatedAt.getTime()) return 'same';
  const comment = r.comment === null ? null : r.comment.slice(0, 5000);
  let cost = 0n;
  const draft = async (reviewId: string, rating: number, text: string | null) => {
    const d = await draftReply(db, { rating, comment: text }, opts.llm);
    cost += d.costMicroIdr;
    const { count } = await db.gbpReply.createMany({ data: [{ reviewId, ...draftData(d) }], skipDuplicates: true });
    if (count === 1) {
      counts.drafts++;
      if (d.author === 'AGENT_LLM') counts.llm++;
    }
  };
  if (!known) {
    const { count } = await db.gbpReview.createMany({ data: [{ locationId, googleName: r.name, rating: r.rating, comment, createdOn, googleUpdatedAt: updatedAt, repliedExternally: r.hasReply }], skipDuplicates: true });
    if (count === 0) return { fresh: false, cost };
    counts.created++;
    const row = await db.gbpReview.findUnique({ where: { googleName: r.name }, select: { id: true } });
    if (row && !r.hasReply && within(createdOn, opts.now, DRAFT_DAYS)) await draft(row.id, r.rating, comment);
    return { fresh: true, cost };
  }
  // A review past its retention has no text kept: a new update time alone is not a change of text.
  const kept = known.createdOn.getTime() < opts.now.getTime() - YEAR_MS;
  const textChanged = known.rating !== r.rating || (!kept && known.comment !== comment);
  const own = known.reply && (['POSTING', 'POSTED'].includes(known.reply.status) || Boolean(known.reply.firstPostedAt));
  await db.gbpReview.update({ where: { id: known.id }, data: { googleUpdatedAt: updatedAt, repliedExternally: r.hasReply && !own, ...(textChanged ? { rating: r.rating, comment } : {}) } });
  if (textChanged) counts.changed++;
  if (!known.reply) {
    if (!r.hasReply && within(createdOn, opts.now, DRAFT_DAYS)) await draft(known.id, r.rating, kept ? null : comment);
  } else if (textChanged && known.reply.status !== 'POSTING') {
    // "Ulasan berubah": back to DRAFT. review_version stays, so the screen can say the text moved since it was approved.
    // An agent's own draft is worded again for the new text; a person's words stay.
    let again = {};
    if (known.reply.author !== 'PERSON') {
      const d = await draftReply(db, { rating: r.rating, comment }, opts.llm);
      cost += d.costMicroIdr;
      if (d.author === 'AGENT_LLM') counts.llm++;
      again = draftData(d);
    }
    await db.gbpReply.update({ where: { id: known.reply.id }, data: { status: 'DRAFT', decidedBy: null, decidedAt: null, postedAt: null, startedAt: null, errorCode: null, attempts: 0, ...again } });
  }
  return { fresh: false, cost };
}

/** Daily: comment nulled after 12 months, rows deleted after 24 (a reply goes with its review). Once a WIB day. */
export async function retainReviews(db: PrismaClient, now: Date, today: string): Promise<{ nulled: number; deleted: number } | null> {
  const dayStart = new Date(`${today}T00:00:00+07:00`);
  if ((await db.agentWorkLog.count({ where: { agentId: 'reputasi', kind: 'GBP_RETENTION', at: { gte: dayStart } } })) > 0) return null;
  const nulled = await db.$executeRaw`UPDATE gbp_reviews SET comment = NULL WHERE comment IS NOT NULL AND created_on < ${now}::timestamptz - interval '12 months'`;
  const deleted = await db.$executeRaw`DELETE FROM gbp_reviews WHERE created_on < ${now}::timestamptz - interval '24 months'`;
  await logWork(db, { agentId: 'reputasi', kind: 'GBP_RETENTION', summary: `nulled=${nulled} deleted=${deleted}`, outcome: 'DONE', at: now });
  return { nulled, deleted };
}

/** "Buat draf": the draft of an older review, on a person's request, by the same template or model path and checks. */
export async function draftOnDemand(db: PrismaClient, access: TeamAccess, reviewId: string, llm: Llm): Promise<{ ok: true; done: string; id: string } | { ok: false; error: string }> {
  if (!mayWriteClaim(access)) return { ok: false, error: 'NOT_ALLOWED' };
  const review = /^[0-9a-f-]{36}$/i.test(reviewId) ? await db.gbpReview.findUnique({ where: { id: reviewId }, include: { reply: true } }) : null;
  if (!review) return { ok: false, error: 'NO_ITEM' };
  if (review.reply || review.repliedExternally) return { ok: false, error: 'WRONG_STATE' };
  const d = await draftReply(db, { rating: review.rating, comment: review.comment }, llm);
  await db.gbpReply.createMany({ data: [{ reviewId, ...draftData(d) }], skipDuplicates: true });
  await logWork(db, { agentId: 'reputasi', kind: 'GBP_DRAFT', summary: `review=${reviewId} llm=${d.author === 'AGENT_LLM' ? 1 : 0}`, outcome: 'DONE', costMicroIdr: d.costMicroIdr });
  return { ok: true, done: 'REPLY_DRAFTED', id: reviewId };
}
