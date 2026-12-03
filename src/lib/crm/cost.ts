// AI-AK8b: "biaya per lead" by source group (Desain Akrab pages 14 and 15). The cost is the weekly LeadSourceCost the
// setelan page already takes (one store), read by month: a week belongs to the month its Monday falls in. Rupiah and
// counts only; no name and no phone number.
import type { Prisma, ProspectSource } from '@/generated/prisma/client';
import { rupiahKira } from '@/lib/read/format';

/** PDF order; the names are board.ts SOURCE_GROUPS. Each ProspectSource is in exactly one group (cost.test.ts). */
export const COST_GROUPS: readonly { group: string; sources: readonly ProspectSource[]; /** Free by definition: "Rp0 (organik)", never asks for a cost. */ organic?: true }[] = [
  { group: 'Iklan', sources: ['LEAD_ADS'] },
  { group: 'WhatsApp', sources: ['WA_NUMBER_3'], organic: true },
  { group: 'Referral (kode mitra)', sources: ['REFERRAL'] },
  { group: 'Riset B2B (badan usaha)', sources: ['B2B_RISET'] },
  { group: 'Pameran', sources: ['EVENT'] },
  { group: 'Lainnya', sources: ['FORM_WARALABA', 'WALK_IN', 'LEGACY_APPLICATION', 'OTHER'] },
];

/** The sources the weekly cost form offers: WhatsApp is organic and never asks. */
export const COSTED_SOURCES: readonly ProspectSource[] = COST_GROUPS.filter((g) => !g.organic).flatMap((g) => g.sources);

export const NO_COST = 'Biaya belum diisi';
export const NO_LEADS = 'Belum ada lead';
export const ORGANIC = 'Rp0 (organik)';

/** The line under a group: cost ÷ the group's leads of the month. A group with no cost row is never Rp0. */
export function perLeadLine(group: string, leads: number, costs: readonly { source: ProspectSource; amountIdr: number }[]): string {
  const g = COST_GROUPS.find((x) => x.group === group);
  if (!g) return NO_COST;
  if (g.organic) return leads > 0 ? `Biaya per lead ${ORGANIC}` : NO_LEADS;
  const mine = costs.filter((c) => g.sources.includes(c.source));
  if (mine.length === 0) return NO_COST;
  if (leads === 0) return NO_LEADS;
  // Cost is stored per source, leads are counted by attribution (the board's count): a walk-in with a referral code counts under Referral.
  return `Biaya per lead ${rupiahKira(Math.round(mine.reduce((sum, c) => sum + c.amountIdr, 0) / leads))}`;
}

/** The weekly costs whose Monday (the stored weekStart) is in the month starting `first`. */
export function monthCosts(tx: Prisma.TransactionClient, first: string) {
  const y = Number(first.slice(0, 4));
  const m = Number(first.slice(5, 7));
  const next = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`;
  return tx.leadSourceCost.findMany({ where: { weekStart: { gte: first, lt: next } }, select: { source: true, amountIdr: true } });
}
