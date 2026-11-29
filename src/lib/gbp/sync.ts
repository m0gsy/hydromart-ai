/**
 * AI-20b: the posting half of the Google Business job, in three steps so Google is never called inside a
 * transaction or under a lock: (a) a short transaction claims the row (FOR UPDATE SKIP LOCKED, QUEUED -> POSTING with
 * the time and one try used), (b) Google is called, (c) a second short transaction writes POSTED or the failure.
 * A row that crashed between (b) and (c) stays POSTING; after 15 minutes it becomes FAILED/AMBIGUOUS and is never
 * sent again on its own. The content rules run again at (a) (a claim withdrawn since approval CANCELS the row).
 * The caller has checked enabled and ready. Nothing here logs a body, token or text.
 */
import type { PrismaClient } from '@/generated/prisma/client';
import { logWork } from '@/lib/agents/spend';
import { checksPass, contentChecks } from '@/lib/content/rules';

import type { GbpClient } from './client';
import { gbpPostOk } from './publish';

/** One clock for the claim time, the 15-minute sweep and the posted time, so a run and its neighbour agree (tests inject one). */
export type Clock = () => Date;
export const MAX_TRIES = 3;
export const STALE_MS = 15 * 60_000;
export type PostCounts = { posted: number; failed: number; cancelled: number; retry: number; skipped: number; ambiguous: number; waitingLocation: number; late: number };
type Outcome = 'posted' | 'failed' | 'cancelled' | 'retry' | 'skipped' | 'ambiguous' | 'late';
type One = { outcome: Outcome; code?: string };
type Taken = { id: string; googleName: string; body: string; attempts: number; itemId: string; claimedAt: Date };
type Claimed = { done: One } | Taken;

/** (a) Claim: lock the row, re-check the rules, mark it POSTING. */
async function claim(db: PrismaClient, id: string, today: string, cta: string | null, clock: Clock): Promise<Claimed> {
  return db.$transaction(async (tx): Promise<Claimed> => {
    const locked = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM gbp_publications WHERE id = ${id}::uuid AND status = 'QUEUED' FOR UPDATE SKIP LOCKED`;
    if (locked.length === 0) return { done: { outcome: 'skipped' } };
    const p = await tx.gbpPublication.findUnique({ where: { id }, include: { location: true, contentItem: { include: { claims: { include: { claim: true } } } } } });
    if (!p || !p.location.active || !p.location.verified) return { done: { outcome: 'skipped' } };
    const item = p.contentItem;
    const cited = item.claims.map(({ claim: c }) => ({ id: c.id, text: c.text, status: c.status, validFrom: c.validFrom, validTo: c.validTo }));
    const end = async (status: 'CANCELLED' | 'FAILED', code: string, outcome: Outcome): Promise<Claimed> => {
      await tx.gbpPublication.update({ where: { id }, data: { status, errorCode: code } });
      return { done: { outcome, code } };
    };
    if (item.status !== 'APPROVED') return end('CANCELLED', 'NOT_APPROVED', 'cancelled');
    // Claims are judged on the day of posting, as the database does when the item goes TAYANG.
    if (!checksPass(contentChecks({ ...item, scheduledOn: today }, cited))) return end('CANCELLED', 'CLAIM_CHANGED', 'cancelled');
    if (!gbpPostOk(item.body)) return end('CANCELLED', 'GBP_RULES', 'cancelled');
    if (!cta) return end('FAILED', 'NO_CTA_URL', 'failed');
    // The claim's own time is the token of this attempt: only a write that presents it may finish the row.
    const claimedAt = clock();
    await tx.gbpPublication.update({ where: { id }, data: { status: 'POSTING', attempts: p.attempts + 1, startedAt: claimedAt, errorCode: null } });
    return { id, googleName: p.location.googleName, body: item.body, attempts: p.attempts + 1, itemId: item.id, claimedAt };
  });
}

/**
 * (c) Write what Google answered, only to the row this claim still owns (POSTING with this claim's time). 429 is a
 * definite "not created" (retry up to MAX_TRIES); 4xx is permanent; no answer or 5xx is AMBIGUOUS. A 2xx that comes
 * back after the sweep made the row AMBIGUOUS resolves it to POSTED (the post exists now); any other late answer
 * writes nothing.
 */
async function finish(db: PrismaClient, c: Taken, res: Awaited<ReturnType<GbpClient['createLocalPost']>>, today: string, now: Date): Promise<One> {
  return db.$transaction(async (tx): Promise<One> => {
    const mine = { id: c.id, status: 'POSTING' as const, startedAt: c.claimedAt };
    if (!res.ok) {
      const retry = res.status === 429 && c.attempts < MAX_TRIES;
      const ambiguous = !res.permanent && res.status !== 429;
      const code = ambiguous ? 'AMBIGUOUS' : res.code;
      const { count } = await tx.gbpPublication.updateMany({ where: mine, data: { status: retry ? 'QUEUED' : 'FAILED', errorCode: code } });
      if (count === 0) return { outcome: 'late', code };
      return { outcome: retry ? 'retry' : ambiguous ? 'ambiguous' : 'failed', code };
    }
    // Only an https link of a sane length is kept (the table and the item both check it).
    const searchUrl = res.data.searchUrl?.startsWith('https://') && res.data.searchUrl.length <= 300 ? res.data.searchUrl : null;
    const data = { status: 'POSTED' as const, googlePostName: res.data.name, searchUrl, errorCode: null, postedAt: now };
    let { count } = await tx.gbpPublication.updateMany({ where: mine, data });
    if (count === 0) ({ count } = await tx.gbpPublication.updateMany({ where: { ...mine, status: 'FAILED', errorCode: 'AMBIGUOUS' }, data }));
    if (count === 0) return { outcome: 'late' };
    if ((await tx.gbpPublication.count({ where: { contentItemId: c.itemId, status: { not: 'POSTED' } } })) === 0) {
      await tx.contentItem.update({ where: { id: c.itemId }, data: { status: 'TAYANG', tayangOn: today, tayangUrl: searchUrl } });
    }
    return { outcome: 'posted' };
  });
}

/**
 * Posts every due QUEUED publication (scheduledOn today or earlier, active verified location); counts only.
 * `go` is asked before each row (a pause or a stop ends the rest of the batch).
 */
export async function syncPosts(db: PrismaClient, client: GbpClient, opts: { today: string; ctaUrl: string | null; now: Date; go?: () => Promise<boolean>; clock?: Clock }): Promise<PostCounts & { lastError: string | null }> {
  const clock = opts.clock ?? (() => new Date());
  const counts: PostCounts = { posted: 0, failed: 0, cancelled: 0, retry: 0, skipped: 0, ambiguous: 0, waitingLocation: 0, late: 0 };
  let lastError: string | null = null;
  const stale = await db.gbpPublication.updateMany({ where: { status: 'POSTING', startedAt: { lt: new Date(clock().getTime() - STALE_MS) } }, data: { status: 'FAILED', errorCode: 'AMBIGUOUS' } });
  counts.ambiguous += stale.count;
  const due = { status: 'QUEUED' as const, contentItem: { scheduledOn: { lte: opts.today } } };
  counts.waitingLocation = await db.gbpPublication.count({ where: { ...due, location: { OR: [{ active: false }, { verified: false }] } } });
  const rows = await db.gbpPublication.findMany({ where: { ...due, location: { active: true, verified: true } }, select: { id: true }, orderBy: { createdAt: 'asc' }, take: 50 });
  for (const { id } of rows) {
    if (opts.go && !(await opts.go())) break;
    const c = await claim(db, id, opts.today, opts.ctaUrl, clock);
    let r: One;
    if ('done' in c) r = c.done;
    else {
      // A thrown error is an answer we cannot read: the same AMBIGUOUS path, and the batch goes on.
      const res = await client.createLocalPost(c.googleName, { summary: c.body, ctaUrl: opts.ctaUrl! }).catch((): { ok: false; permanent: boolean; status: number; code: string } => ({ ok: false, permanent: false, status: 0, code: 'NETWORK' }));
      r = await finish(db, c, res, opts.today, clock());
    }
    counts[r.outcome]++;
    if (r.outcome === 'failed' || r.outcome === 'retry' || r.outcome === 'ambiguous') lastError = r.code ?? null;
  }
  if (rows.length > 0 || stale.count > 0) {
    await logWork(db, { agentId: 'reputasi', kind: 'GBP_SYNC', summary: `posted=${counts.posted} failed=${counts.failed} cancelled=${counts.cancelled} retry=${counts.retry} ambiguous=${counts.ambiguous} late=${counts.late}`, outcome: 'DONE', at: opts.now });
  }
  return { ...counts, lastError };
}
