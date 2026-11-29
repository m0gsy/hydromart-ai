/**
 * AI-20b: the posting half of the Google Business job. A QUEUED publication is locked (FOR UPDATE SKIP LOCKED) for
 * the whole attempt, so two parallel runs cannot post the same item twice; the content rules run again right
 * before the call (a claim withdrawn since approval CANCELS the row, CLAIM_CHANGED). The caller has already
 * checked enabled, ready, not paused and the kill switch. Nothing here logs a body, token or text.
 */
import type { PrismaClient } from '@/generated/prisma/client';
import { logWork } from '@/lib/agents/spend';
import { checksPass, contentChecks } from '@/lib/content/rules';

import type { GbpClient } from './client';
import { gbpPostOk } from './publish';

export const MAX_TRIES = 3;
export type PostCounts = { posted: number; failed: number; cancelled: number; retry: number; skipped: number };
type Outcome = keyof PostCounts;
type One = { outcome: Outcome; code?: string };

async function postOne(db: PrismaClient, client: GbpClient, id: string, today: string, cta: string | null, now: Date): Promise<One> {
  return db.$transaction(
    async (tx): Promise<One> => {
      const locked = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM gbp_publications WHERE id = ${id}::uuid AND status = 'QUEUED' FOR UPDATE SKIP LOCKED`;
      if (locked.length === 0) return { outcome: 'skipped' };
      const p = await tx.gbpPublication.findUnique({ where: { id }, include: { location: true, contentItem: { include: { claims: { include: { claim: true } } } } } });
      if (!p || !p.location.active || !p.location.verified) return { outcome: 'skipped' };
      const item = p.contentItem;
      const cited = item.claims.map(({ claim: c }) => ({ id: c.id, text: c.text, status: c.status, validFrom: c.validFrom, validTo: c.validTo }));
      const cancel = async (code: string): Promise<One> => {
        await tx.gbpPublication.update({ where: { id }, data: { status: 'CANCELLED', errorCode: code } });
        return { outcome: 'cancelled', code };
      };
      if (item.status !== 'APPROVED') return cancel('NOT_APPROVED');
      // Claims are judged on the day of posting, as the database does when the item goes TAYANG.
      if (!checksPass(contentChecks({ ...item, scheduledOn: today }, cited))) return cancel('CLAIM_CHANGED');
      if (!gbpPostOk(item.body)) return cancel('GBP_RULES');
      const fail = async (code: string, permanent: boolean): Promise<One> => {
        const attempts = p.attempts + 1;
        const final = permanent || attempts >= MAX_TRIES;
        await tx.gbpPublication.update({ where: { id }, data: { status: final ? 'FAILED' : 'QUEUED', attempts, errorCode: code } });
        return { outcome: final ? 'failed' : 'retry', code };
      };
      if (!cta) return fail('NO_CTA_URL', true);
      const res = await client.createLocalPost(p.location.googleName, { summary: item.body, ctaUrl: cta });
      if (!res.ok) return fail(res.code, res.permanent);
      const { name } = res.data;
      // Only an https link of a sane length is kept (the table and the item both check it).
      const searchUrl = res.data.searchUrl?.startsWith('https://') && res.data.searchUrl.length <= 300 ? res.data.searchUrl : null;
      await tx.gbpPublication.update({ where: { id }, data: { status: 'POSTED', attempts: p.attempts + 1, googlePostName: name, searchUrl, errorCode: null, postedAt: now } });
      if ((await tx.gbpPublication.count({ where: { contentItemId: item.id, status: { not: 'POSTED' } } })) === 0) {
        await tx.contentItem.update({ where: { id: item.id }, data: { status: 'TAYANG', tayangOn: today, tayangUrl: searchUrl } });
      }
      return { outcome: 'posted' };
    },
    { timeout: 30_000, maxWait: 5_000 },
  );
}

/** Posts every due QUEUED publication (scheduledOn today or earlier, active verified location); counts only. */
export async function syncPosts(db: PrismaClient, client: GbpClient, opts: { today: string; ctaUrl: string | null; now: Date }): Promise<PostCounts & { lastError: string | null }> {
  const counts: PostCounts = { posted: 0, failed: 0, cancelled: 0, retry: 0, skipped: 0 };
  let lastError: string | null = null;
  const due = await db.gbpPublication.findMany({
    where: { status: 'QUEUED', contentItem: { scheduledOn: { lte: opts.today } }, location: { active: true, verified: true } },
    select: { id: true },
    orderBy: { createdAt: 'asc' },
    take: 50,
  });
  for (const { id } of due) {
    const r = await postOne(db, client, id, opts.today, opts.ctaUrl, opts.now);
    counts[r.outcome]++;
    if (r.outcome === 'failed' || r.outcome === 'retry') lastError = r.code ?? null;
  }
  if (due.length > 0) {
    await logWork(db, { agentId: 'reputasi', kind: 'GBP_SYNC', summary: `posted=${counts.posted} failed=${counts.failed} cancelled=${counts.cancelled} retry=${counts.retry}`, outcome: 'DONE', at: opts.now });
  }
  return { ...counts, lastError };
}
