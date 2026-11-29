// AI-17a: the first-touch row of a calon mitra. It runs inside createProspect's transaction (its `inTx`), so the
// prospect and its source are written together or not at all; a repeat phone never reaches it (first touch wins).
import type { AttrChannel, Prisma, SourceBand } from '@/generated/prisma/client';

import { rescoreProspect, scoreSettings } from '@/lib/crm/scoring';
import { META_ID, refOf, tagOf } from './rules';

export type Attribution = {
  channel: AttrChannel;
  /** `?src=`, the campaign name of Lead Ads, or the WhatsApp `Kode:` word. */
  srcCode?: string | null;
  utmCampaign?: string | null;
  utmContent?: string | null;
  /** The referral field or `?ref=`, as typed. */
  ref?: string | null;
  metaFormId?: string | null;
  metaAdId?: string | null;
};

/**
 * Resolves the code (a referral code of this entity first, then a registered campaign) and writes the row. A code that
 * matches nothing stays in `src_code` ("Kode belum terdaftar"); registering the campaign later repairs it (campaigns.ts).
 * Band: REFERRAL when a code matched, AD for a campaign or a Lead Ads lead, else DIRECT.
 */
export async function recordAttribution(tx: Prisma.TransactionClient, legalEntityId: string, prospectId: string, a: Attribution): Promise<void> {
  const src = tagOf(a.srcCode);
  const utmCampaign = tagOf(a.utmCampaign);
  const typed = refOf(a.ref) ?? (src?.startsWith('ref-') ? refOf(src) : null);
  const code = typed ? await tx.referralCode.findFirst({ where: { legalEntityId, code: typed, status: 'ACTIVE' }, select: { id: true } }) : null;
  const tag = [src, utmCampaign].find((t) => t && !t.startsWith('ref-')) ?? null;
  const campaign = !code && tag ? await tx.adCampaign.findUnique({ where: { code: tag }, select: { id: true } }) : null;
  const sourceBand: SourceBand = code ? 'REFERRAL' : campaign || a.channel === 'LEAD_ADS' ? 'AD' : 'DIRECT';
  await tx.leadAttribution.create({
    data: {
      prospectId,
      legalEntityId,
      channel: a.channel,
      srcCode: src ?? (typed ? `ref-${typed}` : null),
      utmCampaign,
      utmContent: tagOf(a.utmContent),
      campaignId: campaign?.id ?? null,
      referralCodeId: code?.id ?? null,
      metaFormId: a.metaFormId && META_ID.test(a.metaFormId) ? a.metaFormId : null,
      metaAdId: a.metaAdId && META_ID.test(a.metaAdId) ? a.metaAdId : null,
      sourceBand,
    },
  });  // AI-17b: the prospect was scored before its source was known; a band that earns points rescores it (0 by default: nothing to do).
  if ((await scoreSettings(tx, legalEntityId, true)).points.sumber[sourceBand] > 0) await rescoreProspect(tx, prospectId, new Date());
}
