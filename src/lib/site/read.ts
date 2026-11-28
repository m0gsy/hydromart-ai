// AI-15 (PR-S2): what the CMS screens read. Never a person's contact data; ids of staff are shown shortened.
import type { PrismaClient } from '@/generated/prisma/client';
import { liveClaims, type LiveClaim } from '@/lib/claims/read';
import { PAGES } from '@/site/pages';

export type PageState = {
  slug: string;
  nav: string;
  /** The newest version of the page (the one being worked on), or null. */
  newest: { id: string; number: number; status: string } | null;
  live: { id: string; number: number; liveFrom: Date } | null;
  /** The LIVE version cites a claim that is no longer valid or legal-cleared today: the public page leaves it out. */
  review: boolean;
};

/** The six pages with their newest and live versions, and the "perlu ditinjau" flag of a live one. */
export async function pageStates(db: PrismaClient, day: string): Promise<PageState[]> {
  const pages = await db.sitePage.findMany({
    include: { versions: { orderBy: { number: 'desc' }, select: { id: true, number: true, status: true, liveFrom: true, claims: { select: { claimId: true } } } } },
  });
  return Promise.all(
    PAGES.map(async (p): Promise<PageState> => {
      const versions = pages.find((x) => x.slug === p.slug)?.versions ?? [];
      const newest = versions[0] ?? null;
      const live = versions.find((v) => v.status === 'LIVE') ?? null;
      const ids = live?.claims.map((c) => c.claimId) ?? [];
      const ok = ids.length === 0 ? [] : await liveClaims(db, { day, legal: 'CLEARED', ids });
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
