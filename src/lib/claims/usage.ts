// AI-15: where a claim is used. Each surface that cites claims adds one entry to SURFACES (the site and AI-24
// add theirs later); no table: the citations already live in the surfaces' own tables.
import type { PrismaClient } from '@/generated/prisma/client';
import { adsOn } from '@/lib/ads/rules';
import { wibDate } from '@/lib/read/format';

export type Usage = { surface: string; refId: string; label: string; status: string; day: string | null; href: string; live: boolean };
type Finder = { surface: string; find: (db: Pick<PrismaClient, 'contentClaim' | 'adVariantClaim'>, claimId: string) => Promise<Usage[]> };

export const SURFACES: Finder[] = [
  {
    surface: 'KONTEN',
    find: async (db, claimId) => {
      const rows = await db.contentClaim.findMany({ where: { claimId }, select: { content: { select: { id: true, title: true, status: true, scheduledOn: true } } } });
      return rows.map(({ content: c }) => ({ surface: 'KONTEN', refId: c.id, label: c.title, status: c.status, day: c.scheduledOn, href: `/konten/${c.id}`, live: c.status === 'APPROVED' || c.status === 'TAYANG' }));
    },
  },
  {
    // AI-30c: an ad variant that cites the claim. Nothing while ADS_ENABLED is blank. A LIVE ad whose claim was withdrawn or has run out
    // says so in red: the code never stops an ad, a person stops it in Meta.
    surface: 'IKLAN',
    find: async (db, claimId) => {
      if (!adsOn()) return [];
      const today = wibDate(Date.now());
      const rows = await db.adVariantClaim.findMany({
        where: { claimId },
        select: { claim: { select: { status: true, validTo: true } }, variant: { select: { id: true, campaignId: true, headline: true, status: true, planStart: true } } },
      });
      return rows.map(({ claim, variant: v }) => {
        const stop = v.status === 'LIVE' && (claim.status !== 'APPROVED' || (claim.validTo !== null && claim.validTo < today));
        return { surface: 'IKLAN', refId: v.id, label: stop ? `Hentikan iklan ini di Meta: ${v.headline}` : v.headline, status: v.status, day: v.planStart, href: `/iklan/${v.campaignId}/varian/${v.id}`, live: v.status === 'APPROVED' || v.status === 'LIVE' };
      });
    },
  },
];

/** Every place the claim is cited, the live ones first, then by day. */
export async function claimUsage(db: Pick<PrismaClient, 'contentClaim' | 'adVariantClaim'>, claimId: string): Promise<Usage[]> {
  const all = (await Promise.all(SURFACES.map((s) => s.find(db, claimId)))).flat();
  return all.sort((a, b) => Number(b.live) - Number(a.live) || (a.day ?? '').localeCompare(b.day ?? ''));
}
