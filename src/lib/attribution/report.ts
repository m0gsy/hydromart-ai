// AI-17a: "Sumber dan biaya iklan": calon mitra by the month they were created (WIB), split by where they came from, with
// what each campaign cost that month. One SQL aggregate: counts only, no name or phone leaves it (as crm/queries.ts summary).
import { Prisma, type PrismaClient } from '@/generated/prisma/client';
import { withLegalEntities } from '@/lib/legal-entity-scope';

import { perUnit } from './rules';

export type SourceRow = {
  key: string;
  label: string;
  leads: number;
  /** Hot or Warm (the manual label counts). */
  warm: number;
  /** Ever reached QUALIFIED or later: a later LOST does not erase it. */
  qualified: number;
  won: number;
  /** Whole rupiah typed for the month; null = nothing typed (campaign rows only). */
  spend: number | null;
  perLead: number | null;
  perQualified: number | null;
  perWon: number | null;
  /** True when the group is too small to show (aggregate access): the counts are then 0 and `small` says why. */
  small: boolean;
};

/** Ever reached QUALIFIED or later: the stage now, the won day, or a STAGE history row (a later LOST does not erase it). */
const QUALIFIED = Prisma.sql`(p."won_at" IS NOT NULL OR p."stage" IN ('QUALIFIED', 'CONSULTATION', 'PRESENTATION', 'NEGOTIATION', 'WON', 'ONBOARDING')
  OR EXISTS (SELECT 1 FROM "prospect_history" h WHERE h."prospect_id" = p."id" AND h."kind" = 'STAGE'
    AND h."to_value" IN ('QUALIFIED', 'CONSULTATION', 'PRESENTATION', 'NEGOTIATION', 'WON', 'ONBOARDING')))`;

type Raw = { grp: string; gid: string | null; leads: number; warm: number; qualified: number; won: number };

const FIXED: Record<string, string> = {
  none: 'Tanpa data sumber',
  direct: 'Langsung (tanpa kode)',
  unmatched: 'Kode belum terdaftar',
  ad: 'Iklan tanpa kampanye terdaftar',
};

/** The groups under `min` people show no counts (aggregate-only access never sees a handful of persons). */
export const maskSmall = (rows: SourceRow[], min: number): SourceRow[] =>
  rows.map((r) => (r.leads > 0 && r.leads < min ? { ...r, label: 'Kelompok kecil', leads: 0, warm: 0, qualified: 0, won: 0, perLead: null, perQualified: null, perWon: null, small: true } : r));

export async function sourceReport(db: PrismaClient, entityIds: readonly string[], month: string, opts: { mask?: boolean } = {}): Promise<SourceRow[]> {
  const { raw, campaigns, codes, spend } = await withLegalEntities(db, entityIds, async (tx) => {
    const raw = await tx.$queryRaw<Raw[]>`
      SELECT CASE WHEN a."id" IS NULL THEN 'none' WHEN a."campaign_id" IS NOT NULL THEN 'campaign' WHEN a."source_band" = 'REFERRAL' THEN 'ref'
                  WHEN a."source_band" = 'AD' THEN 'ad' WHEN a."src_code" IS NOT NULL THEN 'unmatched' ELSE 'direct' END AS grp,
             COALESCE(a."campaign_id"::text, a."referral_code_id"::text) AS gid,
             count(*)::int AS leads,
             count(*) FILTER (WHERE COALESCE(p."score_label_override", p."score_label") IN ('HOT', 'WARM'))::int AS warm,
             count(*) FILTER (WHERE ${QUALIFIED})::int AS qualified,
             count(*) FILTER (WHERE p."won_at" IS NOT NULL)::int AS won
      FROM "prospects" p LEFT JOIN "lead_attributions" a ON a."prospect_id" = p."id"
      WHERE to_char(p."created_at" AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM') = ${month}
      GROUP BY 1, 2 ORDER BY 1, 2`;
    return {
      raw,
      campaigns: await tx.adCampaign.findMany({ select: { id: true, code: true, name: true } }),
      codes: await tx.referralCode.findMany({ select: { id: true, code: true, holderLabel: true } }),
      spend: await tx.adSpend.groupBy({ by: ['campaignId'], where: { month }, _sum: { amountIdr: true } }),
    };
  });
  const campaignName = new Map(campaigns.map((c) => [c.id, `${c.name} (${c.code})`]));
  const codeName = new Map(codes.map((c) => [c.id, `${c.holderLabel} (ref-${c.code})`]));
  const spent = new Map(spend.map((s) => [s.campaignId, s._sum.amountIdr ?? 0]));
  const rows = raw.map((r): SourceRow => {
    const isCampaign = r.grp === 'campaign' && r.gid !== null;
    const money = isCampaign ? (spent.get(r.gid!) ?? null) : null;
    const label = isCampaign ? (campaignName.get(r.gid!) ?? 'Kampanye') : r.grp === 'ref' ? (r.gid ? (codeName.get(r.gid) ?? 'Kode referral') : 'Kode referral (sudah dihapus)') : (FIXED[r.grp] ?? r.grp);
    return {
      key: `${r.grp}:${r.gid ?? ''}`,
      label: r.grp === 'ref' ? `Referral: ${label}` : label,
      leads: r.leads,
      warm: r.warm,
      qualified: r.qualified,
      won: r.won,
      spend: money,
      perLead: perUnit(money, r.leads),
      perQualified: perUnit(money, r.qualified),
      perWon: perUnit(money, r.won),
      small: false,
    };
  });
  // A campaign that was paid for but brought nobody still shows (its cost per lead is "belum ada").
  for (const [id, money] of spent) {
    if (!rows.some((r) => r.key === `campaign:${id}`)) {
      rows.push({ key: `campaign:${id}`, label: campaignName.get(id) ?? 'Kampanye', leads: 0, warm: 0, qualified: 0, won: 0, spend: money, perLead: null, perQualified: null, perWon: null, small: false });
    }
  }
  return opts.mask ? maskSmall(rows, 3) : rows;
}

/** Counts per referral code of one entity, all time (counts only; the people stay on the CRM pages). */
export async function codeCounts(db: PrismaClient, entityId: string): Promise<Map<string, { leads: number; qualified: number; won: number }>> {
  const rows = await withLegalEntities(db, [entityId], (tx) =>
    tx.$queryRaw<{ id: string; leads: number; qualified: number; won: number }[]>`
      SELECT a."referral_code_id"::text AS id, count(*)::int AS leads,
             count(*) FILTER (WHERE ${QUALIFIED})::int AS qualified,
             count(*) FILTER (WHERE p."won_at" IS NOT NULL)::int AS won
      FROM "lead_attributions" a JOIN "prospects" p ON p."id" = a."prospect_id"
      WHERE a."referral_code_id" IS NOT NULL GROUP BY 1`,
  );
  return new Map(rows.map((r) => [r.id, r]));
}
