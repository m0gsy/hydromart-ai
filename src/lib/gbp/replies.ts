/**
 * AI-20c: what a person does to a reply (change it, submit it, approve or reject it, try a failed one again) and
 * the job that posts approved replies. Approval is a second person's: never who submitted the reply nor who last
 * edited it (the database holds the same rule as a CHECK), and only for the review text they saw (`reviewVersion`).
 * There is no "post now" and no approval by rating. Editing a posted reply makes a new approval.
 *
 * Posting is claim, call, guarded write, as for a post: (a) a short transaction locks the row (FOR UPDATE SKIP
 * LOCKED) and marks it POSTING with the time and one try used, (b) Google is called, (c) a second short
 * transaction writes the answer to the row that this claim still owns. A reply that crashed between (b) and (c)
 * stays POSTING; after 15 minutes it becomes FAILED/AMBIGUOUS and is never sent again on its own. Nothing here
 * logs a review text, a reply or a token.
 */
import { createHash } from 'node:crypto';

import type { PrismaClient } from '@/generated/prisma/client';
import type { Who } from '@/lib/agents/control';
import type { TeamAccess } from '@/lib/agents/rules';
import { logWork } from '@/lib/agents/spend';
import { mayDecideClaim, mayWriteClaim } from '@/lib/claims/rules';

import type { GbpClient } from './client';
import type { Clock } from './sync';
import { replyTextOk, reviewVersion } from './reply';

export type ReplyResult = { ok: true; done: string; id: string } | { ok: false; error: string };
const fail = (error: string): ReplyResult => ({ ok: false, error });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const lock = (tx: Pick<PrismaClient, '$queryRaw'>, id: string) => tx.$queryRaw`SELECT id FROM gbp_replies WHERE id = ${id}::uuid FOR UPDATE`;
const load = (tx: Pick<PrismaClient, 'gbpReply'>, id: string) => tx.gbpReply.findUnique({ where: { id }, include: { review: true } });

export const MAX_TRIES = 3;
export const STALE_MS = 15 * 60_000;

/** "Ubah": a draft, a rejected or a failed reply, or a posted one (a new approval), becomes the person's own words. */
export async function editReply(db: PrismaClient, who: Who, access: TeamAccess, id: string, bodyRaw: string): Promise<ReplyResult> {
  if (!mayWriteClaim(access)) return fail('NOT_ALLOWED');
  if (!UUID.test(id)) return fail('NO_ITEM');
  const body = bodyRaw.trim();
  if (!replyTextOk(body)) return fail('REPLY_RULES');
  return db.$transaction(async (tx) => {
    await lock(tx, id);
    const r = await load(tx, id);
    if (!r) return fail('NO_ITEM');
    if (!['DRAFT', 'REJECTED', 'FAILED', 'POSTED'].includes(r.status) || r.review.repliedExternally) return fail('WRONG_STATE');
    await tx.gbpReply.update({ where: { id }, data: { body, author: 'PERSON', model: null, status: 'DRAFT', lastEditedBy: who.sub, submittedBy: null, decidedBy: null, decidedAt: null, postedAt: null, startedAt: null, errorCode: null, attempts: 0 } });
    return { ok: true, done: 'REPLY_SAVED', id } as const;
  });
}

/** "Ajukan": the text rules run, then the reply is PENDING for the review text as it is now. */
export async function submitReply(db: PrismaClient, who: Who, access: TeamAccess, id: string): Promise<ReplyResult> {
  if (!mayWriteClaim(access)) return fail('NOT_ALLOWED');
  if (!UUID.test(id)) return fail('NO_ITEM');
  return db.$transaction(async (tx) => {
    await lock(tx, id);
    const r = await load(tx, id);
    if (!r) return fail('NO_ITEM');
    if ((r.status !== 'DRAFT' && r.status !== 'REJECTED') || r.review.repliedExternally) return fail('WRONG_STATE');
    if (!replyTextOk(r.body)) return fail('REPLY_RULES');
    await tx.gbpReply.update({ where: { id }, data: { status: 'PENDING', submittedBy: who.sub, reviewVersion: reviewVersion(r.review.comment, r.review.googleUpdatedAt), decidedBy: null, decidedAt: null } });
    return { ok: true, done: 'REPLY_SUBMITTED', id } as const;
  });
}

/** Approve or reject: aiTeamManage, a second person, and for the review text the approver saw (`version`). */
export async function decideReply(db: PrismaClient, who: Who, access: TeamAccess, id: string, decision: 'APPROVED' | 'REJECTED', version: string, now: Date = new Date()): Promise<ReplyResult> {
  if (!mayDecideClaim(access)) return fail('NOT_ALLOWED');
  if (!UUID.test(id)) return fail('NO_ITEM');
  return db.$transaction(async (tx) => {
    await lock(tx, id);
    const r = await load(tx, id);
    if (!r) return fail('NO_ITEM');
    if (r.status !== 'PENDING') return fail('WRONG_STATE');
    if ([r.submittedBy, r.lastEditedBy].includes(who.sub)) return fail('SAME_PERSON');
    if (decision === 'APPROVED') {
      const current = reviewVersion(r.review.comment, r.review.googleUpdatedAt);
      if (r.review.repliedExternally) return fail('WRONG_STATE');
      if (version !== r.reviewVersion || version !== current) return fail('STALE');
      if (!replyTextOk(r.body)) return fail('REPLY_RULES');
    }
    await tx.gbpReply.update({ where: { id }, data: { status: decision, decidedBy: who.sub, decidedAt: now } });
    await logWork(tx, { agentId: 'reputasi', kind: decision === 'APPROVED' ? 'GBP_REPLY_APPROVED' : 'GBP_REPLY_REJECTED', summary: `reply=${id}`, outcome: 'DONE', at: now });
    return { ok: true, done: decision === 'APPROVED' ? 'REPLY_APPROVED' : 'REPLY_REJECTED', id } as const;
  });
}

/**
 * "Coba lagi": a FAILED reply goes back to APPROVED with no tries used. One that may be live (AMBIGUOUS) needs a person
 * to have looked. One whose reply on Google was changed outside the system (EDITED_ON_GOOGLE) needs the person to say
 * they read it and want to replace it; the review is then read again and the hash of the text Google holds now becomes
 * the one the next send compares with, so the send goes ahead unless the owner edits again in between.
 */
export async function retryReply(db: PrismaClient, access: TeamAccess, id: string, checked = false, client?: GbpClient): Promise<ReplyResult> {
  if (!mayWriteClaim(access)) return fail('NOT_ALLOWED');
  if (!UUID.test(id)) return fail('NO_ITEM');
  const row = await db.gbpReply.findUnique({ where: { id }, include: { review: true } });
  if (row?.status === 'FAILED' && row.errorCode === EDITED_ON_GOOGLE) {
    if (!checked) return fail('NEED_READ');
    const seen = client ? await client.getReview(row.review.googleName).catch(() => null) : null;
    if (!seen?.ok) return fail('GOOGLE_FAILED');
    const { count } = await db.gbpReply.updateMany({ where: { id, status: 'FAILED', errorCode: EDITED_ON_GOOGLE }, data: { status: 'APPROVED', attempts: 0, errorCode: null, startedAt: null, lastPostedSha256: sha(seen.data.replyComment ?? '') } });
    return count === 1 ? { ok: true, done: 'REPLY_RETRIED', id } : fail('WRONG_STATE');
  }
  const where = { id, status: 'FAILED' as const, ...(checked ? {} : { NOT: { errorCode: 'AMBIGUOUS' } }) };
  const { count } = await db.gbpReply.updateMany({ where, data: { status: 'APPROVED', attempts: 0, errorCode: null, startedAt: null } });
  if (count === 1) return { ok: true, done: 'REPLY_RETRIED', id };
  const unchecked = !checked && (await db.gbpReply.count({ where: { id, status: 'FAILED', errorCode: 'AMBIGUOUS' } })) === 1;
  return fail(unchecked ? 'NEED_CHECK' : 'WRONG_STATE');
}

export type ReplyCounts = { posted: number; failed: number; retry: number; reset: number; ambiguous: number; late: number; skipped: number; external: number; waiting: number };
type Outcome = keyof ReplyCounts;
type Taken = { id: string; lastSha: string | null; reviewId: string; googleName: string; body: string; attempts: number; claimedAt: Date; first: Date | null };
type Claimed = { done: { outcome: Outcome; code?: string } } | Taken;

/** (a) Claim: lock the row, check it again, mark it POSTING. A review that changed since approval sends the reply back to DRAFT. */
async function claim(db: PrismaClient, id: string, clock: Clock): Promise<Claimed> {
  return db.$transaction(async (tx): Promise<Claimed> => {
    const locked = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM gbp_replies WHERE id = ${id}::uuid AND status = 'APPROVED' FOR UPDATE SKIP LOCKED`;
    if (locked.length === 0) return { done: { outcome: 'skipped' } };
    const r = await load(tx, id);
    const loc = r ? await tx.gbpLocation.findUnique({ where: { id: r.review.locationId } }) : null;
    if (!r || !loc?.active || !loc.verified || r.review.repliedExternally) return { done: { outcome: 'skipped' } };
    if (r.reviewVersion !== reviewVersion(r.review.comment, r.review.googleUpdatedAt)) {
      await tx.gbpReply.update({ where: { id }, data: { status: 'DRAFT', decidedBy: null, decidedAt: null } });
      return { done: { outcome: 'reset' } };
    }
    if (!replyTextOk(r.body)) {
      await tx.gbpReply.update({ where: { id }, data: { status: 'FAILED', errorCode: 'REPLY_RULES' } });
      return { done: { outcome: 'failed', code: 'REPLY_RULES' } };
    }
    const claimedAt = clock();
    await tx.gbpReply.update({ where: { id }, data: { status: 'POSTING', attempts: r.attempts + 1, startedAt: claimedAt, errorCode: null } });
    return { id, lastSha: r.lastPostedSha256, reviewId: r.reviewId, googleName: r.review.googleName, body: r.body, attempts: r.attempts + 1, claimedAt, first: r.firstPostedAt };
  });
}

/** The error code of a reply held back because the reply on Google is no longer the one we sent. */
export const EDITED_ON_GOOGLE = 'EDITED_ON_GOOGLE';
/** Google may trim or normalise what it stores, so both sides are hashed through this: LF line ends, trimmed, NFC. */
export const normalise = (text: string): string => text.replace(/\r\n/g, '\n').trim().normalize('NFC');
export const sha = (text: string): string => createHash('sha256').update(normalise(text)).digest('hex');
const owned = (c: Taken) => ({ id: c.id, status: 'POSTING' as const, startedAt: c.claimedAt });

/**
 * Nothing was sent. `unread` (429, 5xx, network) and `external` give the claim back as APPROVED with the try returned;
 * a permanent read failure (the review is gone, or we may not read it) and an edit made on Google end the reply as
 * FAILED with a code, so no run re-reads it forever.
 */
async function release(db: PrismaClient, c: Taken, why: 'external' | 'unread' | { failed: string }): Promise<{ outcome: Outcome; code?: string }> {
  const failed = typeof why === 'object';
  const data = failed ? { status: 'FAILED' as const, errorCode: why.failed, attempts: c.attempts - 1, startedAt: null } : { status: 'APPROVED' as const, attempts: c.attempts - 1, startedAt: null, errorCode: null };
  const { count } = await db.gbpReply.updateMany({ where: owned(c), data });
  if (count === 0) return { outcome: 'late' };
  if (why === 'external') await db.gbpReview.updateMany({ where: { id: c.reviewId }, data: { repliedExternally: true } });
  return failed ? { outcome: 'failed', code: why.failed } : { outcome: why === 'external' ? 'external' : 'waiting' };
}

/** (c) Write what Google answered, only to the row this claim still owns. 429 is a definite "not sent"; 4xx permanent; no answer or 5xx AMBIGUOUS. */
async function finish(db: PrismaClient, c: Taken, res: Awaited<ReturnType<GbpClient['putReply']>>, now: Date): Promise<{ outcome: Outcome; code?: string }> {
  const mine = owned(c);
  if (!res.ok) {
    const retry = res.status === 429 && c.attempts < MAX_TRIES;
    const ambiguous = !res.permanent && res.status !== 429;
    const code = ambiguous ? 'AMBIGUOUS' : res.code;
    const { count } = await db.gbpReply.updateMany({ where: mine, data: { status: retry ? 'APPROVED' : 'FAILED', errorCode: code } });
    if (count === 0) return { outcome: 'late', code };
    return { outcome: retry ? 'retry' : ambiguous ? 'ambiguous' : 'failed', code };
  }
  const data = { status: 'POSTED' as const, postedAt: now, firstPostedAt: c.first ?? now, errorCode: null, lastPostedSha256: sha(c.body) };
  let { count } = await db.gbpReply.updateMany({ where: mine, data });
  // A 2xx that comes back after the sweep made the row AMBIGUOUS resolves it: the reply exists now.
  if (count === 0) ({ count } = await db.gbpReply.updateMany({ where: { ...mine, status: 'FAILED', errorCode: 'AMBIGUOUS' }, data }));
  return { outcome: count === 0 ? 'late' : 'posted' };
}

/**
 * Posts every APPROVED reply (active verified location, review not answered elsewhere); counts only. `go` is asked
 * before each row. `skipLocations` are the locations whose review walk failed in this run: nothing is posted there,
 * because an answer given on Google may be missing from what we hold. Right before each PUT the review is read from
 * Google again: one that already has a reply (the owner answered on Google, which does not change its update time)
 * is marked answered elsewhere, and a read that fails posts nothing (a retryable failure leaves the reply waiting, a permanent one ends it FAILED). For a reply we
 * sent before, the text Google holds must still hash to what we last sent, or nothing is posted (EDITED_ON_GOOGLE).
 */
export async function postReplies(db: PrismaClient, client: GbpClient, opts: { clock?: Clock; go?: () => Promise<boolean>; skipLocations?: readonly string[] } = {}): Promise<ReplyCounts & { lastError: string | null }> {
  const clock = opts.clock ?? (() => new Date());
  const counts: ReplyCounts = { posted: 0, failed: 0, retry: 0, reset: 0, ambiguous: 0, late: 0, skipped: 0, external: 0, waiting: 0 };
  let lastError: string | null = null;
  const stale = await db.gbpReply.updateMany({ where: { status: 'POSTING', startedAt: { lt: new Date(clock().getTime() - STALE_MS) } }, data: { status: 'FAILED', errorCode: 'AMBIGUOUS' } });
  counts.ambiguous += stale.count;
  const notIn = opts.skipLocations?.length ? { locationId: { notIn: [...opts.skipLocations] } } : {};
  const rows = await db.gbpReply.findMany({ where: { status: 'APPROVED', review: { repliedExternally: false, ...notIn, location: { active: true, verified: true } } }, select: { id: true }, orderBy: { createdAt: 'asc' }, take: 50 });
  for (const { id } of rows) {
    if (opts.go && !(await opts.go())) break;
    const c = await claim(db, id, clock);
    let r: { outcome: Outcome; code?: string };
    if ('done' in c) r = c.done;
    else {
      const seen = await client.getReview(c.googleName).catch((): { ok: false } => ({ ok: false }));
      // A reply we sent before is only replaced while the one on Google is still what we sent. A row posted before the
      // hash existed (first set, hash null) counts as edited: right while nothing has been posted in production
      // (the feature is off), so there is no backfill.
      const edited = seen.ok && c.first !== null && sha(seen.data.replyComment ?? '') !== c.lastSha;
      if (!seen.ok) r = await release(db, c, 'permanent' in seen && seen.permanent ? { failed: seen.status === 404 ? 'NOT_FOUND' : seen.status === 403 ? 'FORBIDDEN' : seen.code } : 'unread');
      else if (edited) r = await release(db, c, { failed: EDITED_ON_GOOGLE });
      else if (c.first === null && seen.data.hasReply) r = await release(db, c, 'external');
      else {
        // A thrown error is an answer we cannot read: the same AMBIGUOUS path, and the batch goes on.
        const res = await client.putReply(c.googleName, c.body).catch((): { ok: false; permanent: boolean; status: number; code: string } => ({ ok: false, permanent: false, status: 0, code: 'NETWORK' }));
        r = await finish(db, c, res, clock());
      }
    }
    counts[r.outcome]++;
    if (r.outcome === 'failed' || r.outcome === 'retry' || r.outcome === 'ambiguous') lastError = r.code ?? null;
  }
  if (rows.length > 0 || stale.count > 0) {
    await logWork(db, { agentId: 'reputasi', kind: 'GBP_REPLIES', summary: `posted=${counts.posted} failed=${counts.failed} retry=${counts.retry} reset=${counts.reset} ambiguous=${counts.ambiguous} late=${counts.late} external=${counts.external} waiting=${counts.waiting}`, outcome: 'DONE', at: clock() });
  }
  return { ...counts, lastError };
}
