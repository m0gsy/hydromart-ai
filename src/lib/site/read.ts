// AI-15 (PR-S2): what the CMS screens read. Never a person's contact data; ids of staff are shown shortened.
import type { PrismaClient } from '@/generated/prisma/client';
import { liveClaims, type LiveClaim } from '@/lib/claims/read';
import { wibDate } from '@/lib/read/format';
import { CODE_PAGES, PAGES } from '@/site/pages';

export type PageState = {
  slug: string;
  nav: string;
  /** The newest version of the page (the one being worked on), or null. */
  newest: { id: string; number: number; status: string } | null;
  live: { id: string; number: number; liveFrom: Date } | null;
  /** The LIVE version cites a claim that is no longer valid or legal-cleared today: the public page leaves it out. */
  review: boolean;
};

/** The pages that have versions (a page of code alone has none), with the newest and the live one, and the "perlu ditinjau" flag of a live one. */
export async function pageStates(db: PrismaClient, day: string): Promise<PageState[]> {
  const pages = await db.sitePage.findMany({
    include: { versions: { orderBy: { number: 'desc' }, select: { id: true, number: true, status: true, liveFrom: true, claims: { select: { claimId: true } } } } },
  });
  return Promise.all(
    PAGES.filter((p) => !CODE_PAGES.some((c) => c.slug === p.slug)).map(async (p): Promise<PageState> => {
      const versions = pages.find((x) => x.slug === p.slug)?.versions ?? [];
      const newest = versions[0] ?? null;
      const live = versions.find((v) => v.status === 'LIVE') ?? null;
      const ids = live?.claims.map((c) => c.claimId) ?? [];
      const ok = ids.length === 0 ? [] : await liveClaims(db, { day, legal: 'SITE', ids });
      return {
        slug: p.slug,
        nav: p.nav,
        newest: newest ? { id: newest.id, number: newest.number, status: newest.status } : null,
        live: live?.liveFrom ? { id: live.id, number: live.number, liveFrom: live.liveFrom } : null,
        review: ok.length !== ids.length,
      };
    }),
  );
}

/** The claims a draft may pick: approved and valid today, with their legal state (a "Belum ditinjau hukum" claim can be drafted, not published). */
export const pickableClaims = (db: Pick<PrismaClient, 'claim'>, day: string): Promise<LiveClaim[]> => liveClaims(db, { day, legal: 'ANY' });

export type SiteStatsRow = { path: string; nav: string; views: number; waClicks: number; formsSent: number };
export const STATS_DAYS = 30;

/** Per page, the last 30 WIB days (today included) of the first-party counts: views, WhatsApp clicks, forms sent. Aggregates only. */
export async function siteStats(db: Pick<PrismaClient, 'siteDailyHit'>, now: number): Promise<{ from: string; rows: SiteStatsRow[] }> {
  const from = wibDate(now - (STATS_DAYS - 1) * 86_400_000);
  const sums = await db.siteDailyHit.groupBy({ by: ['path', 'kind'], where: { day: { gte: from } }, _sum: { hits: true } });
  const n = (path: string, kind: string) => sums.find((s) => s.path === path && s.kind === kind)?._sum.hits ?? 0;
  return { from, rows: PAGES.map((p) => ({ path: p.path, nav: p.nav, views: n(p.path, 'VIEW'), waClicks: n(p.path, 'WA_CLICK'), formsSent: n(p.path, 'FORM_SENT') })) };
}
