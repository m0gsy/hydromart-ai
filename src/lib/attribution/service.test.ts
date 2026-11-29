import { describe, expect, it, vi } from 'vitest';

import { createCampaign, issueCode, removeCode, saveSpend, setCodeStatus } from './service';

const tx = {
  prospect: { findUnique: vi.fn(), update: vi.fn() },
  leadScoreSettings: { findUnique: vi.fn() },
  referralCode: { findFirst: vi.fn(), create: vi.fn(), updateMany: vi.fn(), deleteMany: vi.fn() },
  adCampaign: { findUnique: vi.fn() },
  adSpend: { upsert: vi.fn() },
  adSpendEvent: { create: vi.fn() },
  leadAttribution: { updateMany: vi.fn(), findMany: vi.fn(async (): Promise<unknown[]> => []) },
};
const db = { adCampaign: { create: vi.fn(), updateMany: vi.fn() }, $transaction: async (work: (t: unknown) => unknown) => work({ ...tx, $executeRaw: vi.fn() }) };
const E = '33333333-4444-4555-8666-777777777777';
const ME = '11111111-1111-4111-8111-111111111111';
const K = '00000000-0000-4000-8000-0000000000a1';
const base = { code: 'meta-nov', name: 'Meta November', objective: 'LEAD_ADS' as const };

describe('createCampaign', () => {
  it('refuses a bad or reserved code and bad plan values before touching the database', async () => {
    expect(await createCampaign(db as never, [E], ME, { ...base, code: 'Bad Code' })).toEqual({ ok: false, error: 'CODE_SHAPE' });
    expect(await createCampaign(db as never, [E], ME, { ...base, code: 'ref-ab2cde' })).toEqual({ ok: false, error: 'CODE_RESERVED' });
    expect(await createCampaign(db as never, [E], ME, { ...base, plannedStart: '2026-12-02', plannedEnd: '2026-12-01' })).toEqual({ ok: false, error: 'INVALID' });
    expect(await createCampaign(db as never, [E], ME, { ...base, budgetIdrPlanned: 2_000_000_001 })).toEqual({ ok: false, error: 'INVALID' });
    expect(await createCampaign(db as never, [E], ME, { ...base, name: ' ' })).toEqual({ ok: false, error: 'INVALID' });
    expect(db.adCampaign.create).not.toHaveBeenCalled();
  });
  it('saves, then links the leads that came in under the code before it was registered', async () => {
    db.adCampaign.create.mockResolvedValue({ id: K });
    expect(await createCampaign(db as never, [E], ME, { ...base, code: 'META-Nov' })).toEqual({ ok: true });
    expect(db.adCampaign.create).toHaveBeenCalledWith({ data: expect.objectContaining({ code: 'meta-nov', createdBy: ME }) });
    expect(tx.leadAttribution.updateMany).toHaveBeenCalledWith({ where: expect.objectContaining({ campaignId: null, srcCode: 'meta-nov', sourceBand: { in: ['DIRECT', 'AD'] } }), data: { campaignId: K, sourceBand: 'AD' } });
  });
  it('rescores the repaired leads only when AD earns points (AI-17b)', async () => {
    const P1 = '00000000-0000-4000-8000-000000000001';
    db.adCampaign.create.mockResolvedValue({ id: K });
    tx.leadAttribution.findMany.mockResolvedValue([{ prospectId: P1, legalEntityId: E }]);
    tx.prospect.findUnique.mockResolvedValue({ id: P1, legalEntityId: E, capitalRange: 'UNKNOWN', locationOwnership: 'UNKNOWN', seriousness: 'NOT_ASSESSED', startPlan: 'UNDECIDED', responsiveness: 'NOT_ASSESSED', attributions: [{ sourceBand: 'AD' }] });
    tx.prospect.update.mockClear();
    tx.leadScoreSettings.findUnique.mockResolvedValue(null);
    await createCampaign(db as never, [E], ME, base);
    expect(tx.prospect.update).not.toHaveBeenCalled();
    tx.leadScoreSettings.findUnique.mockResolvedValue({ hotMin: 70, warmMin: 40, points: { sumber: { AD: 6 } } });
    await createCampaign(db as never, [E], ME, base);
    expect(tx.prospect.update).toHaveBeenCalledTimes(1);
    expect(tx.prospect.update.mock.calls[0]![0]).toMatchObject({ where: { id: P1 }, data: { scoreValue: 6 } });
  });
  it('says CODE_TAKEN on a clash', async () => {
    db.adCampaign.create.mockRejectedValue({ code: 'P2002' });
    expect(await createCampaign(db as never, [E], ME, base)).toEqual({ ok: false, error: 'CODE_TAKEN' });
  });
});

describe('saveSpend', () => {
  const input = { campaignId: K, month: '2026-11', amountIdr: 1_500_000 };
  it('refuses a bad month, a fraction, a negative or too large amount', async () => {
    for (const bad of [{ month: '2026-13' }, { month: '2026-1' }, { amountIdr: 1.5 }, { amountIdr: -1 }, { amountIdr: 2_000_000_001 }]) {
      expect(await saveSpend(db as never, E, ME, { ...input, ...bad })).toEqual({ ok: false, error: 'INVALID' });
    }
    expect(tx.adSpend.upsert).not.toHaveBeenCalled();
  });
  it('saves the amount and appends the event in the same transaction', async () => {
    tx.adCampaign.findUnique.mockResolvedValue({ id: K });
    expect(await saveSpend(db as never, E, ME, input)).toEqual({ ok: true });
    expect(tx.adSpend.upsert).toHaveBeenCalledWith(expect.objectContaining({ where: { campaignId_legalEntityId_month: { campaignId: K, legalEntityId: E, month: '2026-11' } } }));
    expect(tx.adSpendEvent.create).toHaveBeenCalledWith({ data: expect.objectContaining({ amountIdr: 1_500_000, byAccount: ME, month: '2026-11' }) });
  });
  it('says NOT_FOUND for a campaign that does not exist', async () => {
    tx.adCampaign.findUnique.mockResolvedValue(null);
    expect(await saveSpend(db as never, E, ME, input)).toEqual({ ok: false, error: 'NOT_FOUND' });
  });
});

describe('referral codes', () => {
  it('issues a code under the holder label, the entity of the caller, and no reward field', async () => {
    tx.referralCode.findFirst.mockResolvedValue(null);
    expect(await issueCode(db as never, E, ME, { holderKind: 'STAFF', holderLabel: ' Sales Bekasi ' })).toEqual({ ok: true });
    const data = tx.referralCode.create.mock.calls[0]![0].data as Record<string, unknown>;
    expect(data).toMatchObject({ legalEntityId: E, holderKind: 'STAFF', holderLabel: 'Sales Bekasi', holderProspectId: null, issuedBy: ME });
    expect(data.code).toMatch(/^[23456789abcdefghjkmnpqrstuvwxyz]{6}$/);
    expect(Object.keys(data).join()).not.toMatch(/reward|points|imbalan/i);
  });
  it('a partner code keeps the label as typed, never the prospect name; an unknown partner is NOT_FOUND', async () => {
    const P = '00000000-0000-4000-8000-0000000000c1';
    tx.prospect.findUnique.mockResolvedValue({ id: P });
    expect(await issueCode(db as never, E, ME, { holderKind: 'PARTNER', holderProspectId: P, holderLabel: 'Mitra Bekasi Timur' })).toEqual({ ok: true });
    expect(tx.referralCode.create).toHaveBeenLastCalledWith({ data: expect.objectContaining({ holderLabel: 'Mitra Bekasi Timur', holderProspectId: P }) });
    expect(await issueCode(db as never, E, ME, { holderKind: 'PARTNER', holderProspectId: P, holderLabel: '' })).toEqual({ ok: false, error: 'INVALID' });
    tx.prospect.findUnique.mockResolvedValue(null);
    expect(await issueCode(db as never, E, ME, { holderKind: 'PARTNER', holderProspectId: P, holderLabel: 'Mitra' })).toEqual({ ok: false, error: 'NOT_FOUND' });
  });
  it('an empty or too long label is INVALID; the database limit answers LIMIT', async () => {
    expect(await issueCode(db as never, E, ME, { holderKind: 'STAFF', holderLabel: ' ' })).toEqual({ ok: false, error: 'INVALID' });
    expect(await issueCode(db as never, E, ME, { holderKind: 'STAFF', holderLabel: 'x'.repeat(81) })).toEqual({ ok: false, error: 'INVALID' });
    for (const bad of ['Budi 081234567890', 'budi@x.id', 'http://x.id']) expect(await issueCode(db as never, E, ME, { holderKind: 'STAFF', holderLabel: bad })).toEqual({ ok: false, error: 'INVALID' });
    tx.referralCode.create.mockRejectedValueOnce(new Error('at most 2 referral codes per holder'));
    expect(await issueCode(db as never, E, ME, { holderKind: 'STAFF', holderLabel: 'Sales' })).toEqual({ ok: false, error: 'LIMIT' });
  });
  it('Cabut stamps the day; Hapus only touches a retired code', async () => {
    const id = '00000000-0000-4000-8000-0000000000c2';
    const now = new Date('2026-12-02T03:00:00Z');
    tx.referralCode.updateMany.mockResolvedValue({ count: 1 });
    expect(await setCodeStatus(db as never, E, id, 'RETIRED', now)).toEqual({ ok: true });
    expect(tx.referralCode.updateMany).toHaveBeenCalledWith({ where: { id, status: { not: 'RETIRED' } }, data: { status: 'RETIRED', retiredAt: now } });
    tx.referralCode.deleteMany.mockResolvedValue({ count: 0 });
    expect(await removeCode(db as never, E, id)).toEqual({ ok: false, error: 'NOT_RETIRED' });
    expect(tx.referralCode.deleteMany).toHaveBeenCalledWith({ where: { id, status: 'RETIRED' } });
  });
});
