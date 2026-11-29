import { describe, expect, it, vi } from 'vitest';

import { recordAttribution } from './record';

const ENTITY = '33333333-4444-4555-8666-777777777777';
const P = '00000000-0000-4000-8000-000000000001';

function world(over: { code?: { id: string } | null; campaign?: { id: string } | null; points?: unknown } = {}) {
  const create = vi.fn();
  const findUnique = vi.fn(async () => ({ id: P, legalEntityId: ENTITY, capitalRange: 'UNKNOWN', locationOwnership: 'UNKNOWN', seriousness: 'NOT_ASSESSED', startPlan: 'UNDECIDED', responsiveness: 'NOT_ASSESSED', attributions: [{ sourceBand: 'AD' }] }));
  const update = vi.fn();
  const findCode = vi.fn(async () => over.code ?? null);
  const findCampaign = vi.fn(async () => over.campaign ?? null);
  const tx = { referralCode: { findFirst: findCode }, adCampaign: { findUnique: findCampaign }, leadAttribution: { create }, $queryRaw: async () => [], leadScoreSettings: { findUnique: async () => (over.points ? { hotMin: 70, warmMin: 40, points: over.points } : null) }, prospect: { findUnique, update } };
  return { tx: tx as never, create, findCode, findCampaign, update };
}
const written = (w: ReturnType<typeof world>) => (w.create.mock.calls[0]![0] as { data: Record<string, unknown> }).data;

describe('recordAttribution', () => {
  it('rescores the prospect only when its band earns points (AI-17b)', async () => {
    const off = world({ campaign: { id: 'k1' } });
    await recordAttribution(off.tx, ENTITY, P, { channel: 'FORM', srcCode: 'meta-nov' });
    expect(off.update).not.toHaveBeenCalled();
    const on = world({ campaign: { id: 'k1' }, points: { sumber: { AD: 7 } } });
    await recordAttribution(on.tx, ENTITY, P, { channel: 'FORM', srcCode: 'meta-nov' });
    expect(on.update.mock.calls[0]![0]).toMatchObject({ data: { scoreValue: 7 } });
  });
  it('a referral code of this entity wins over a campaign: band REFERRAL', async () => {
    const w = world({ code: { id: 'c1' }, campaign: { id: 'k1' } });
    await recordAttribution(w.tx, ENTITY, P, { channel: 'FORM', srcCode: 'meta-nov', ref: 'REF-ab2cde' });
    expect(w.findCode).toHaveBeenCalledWith({ where: { legalEntityId: ENTITY, code: 'ab2cde', status: 'ACTIVE' }, select: { id: true } });
    expect(w.findCampaign).not.toHaveBeenCalled();
    expect(written(w)).toMatchObject({ prospectId: P, legalEntityId: ENTITY, channel: 'FORM', referralCodeId: 'c1', campaignId: null, sourceBand: 'REFERRAL', srcCode: 'meta-nov' });
  });
  it('a ref- tag in the link or the WhatsApp line is the same as the field', async () => {
    const w = world({ code: { id: 'c1' } });
    await recordAttribution(w.tx, ENTITY, P, { channel: 'WHATSAPP', srcCode: 'ref-ab2cde' });
    expect(written(w)).toMatchObject({ sourceBand: 'REFERRAL', referralCodeId: 'c1', srcCode: 'ref-ab2cde', channel: 'WHATSAPP' });
  });
  it('a registered campaign is AD', async () => {
    const w = world({ campaign: { id: 'k1' } });
    await recordAttribution(w.tx, ENTITY, P, { channel: 'FORM', srcCode: 'meta-nov', utmContent: 'v1' });
    expect(written(w)).toMatchObject({ campaignId: 'k1', sourceBand: 'AD', srcCode: 'meta-nov', utmContent: 'v1' });
  });
  it('an unknown code stays in src_code and reads DIRECT', async () => {
    const w = world();
    await recordAttribution(w.tx, ENTITY, P, { channel: 'FORM', srcCode: 'who-knows' });
    expect(written(w)).toMatchObject({ campaignId: null, referralCodeId: null, sourceBand: 'DIRECT', srcCode: 'who-knows' });
  });
  it('an unknown referral code is kept as ref- and reads DIRECT: no signal that it is wrong', async () => {
    const w = world();
    await recordAttribution(w.tx, ENTITY, P, { channel: 'FORM', ref: 'ab2cde' });
    expect(written(w)).toMatchObject({ referralCodeId: null, sourceBand: 'DIRECT', srcCode: 'ref-ab2cde' });
  });
  it('a Lead Ads lead is AD even with no registered campaign, and keeps the Meta ids that fit', async () => {
    const w = world();
    await recordAttribution(w.tx, ENTITY, P, { channel: 'LEAD_ADS', srcCode: 'meta-70001', metaFormId: '70001', metaAdId: 'not digits' });
    expect(written(w)).toMatchObject({ sourceBand: 'AD', campaignId: null, metaFormId: '70001', metaAdId: null });
  });
  it('a bad tag is dropped, not an error', async () => {
    const w = world();
    await recordAttribution(w.tx, ENTITY, P, { channel: 'FORM', srcCode: 'bad tag!', utmCampaign: 'x y', ref: 'nope' });
    expect(written(w)).toMatchObject({ srcCode: null, utmCampaign: null, sourceBand: 'DIRECT' });
    expect(w.findCode).not.toHaveBeenCalled();
  });
});
