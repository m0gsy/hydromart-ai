import { describe, expect, it, vi } from 'vitest';

import { maskSmall, sourceReport } from './report';

vi.mock('@/lib/legal-entity-scope', () => ({ withLegalEntities: (_db: unknown, _ids: unknown, work: (tx: unknown) => unknown) => work(tx) }));
const tx = {
  $queryRaw: vi.fn(),
  adCampaign: { findMany: vi.fn() },
  referralCode: { findMany: vi.fn() },
  adSpend: { groupBy: vi.fn() },
};
const K1 = '00000000-0000-4000-8000-0000000000a1';
const K2 = '00000000-0000-4000-8000-0000000000a2';
const R1 = '00000000-0000-4000-8000-0000000000b1';

describe('sourceReport', () => {
  it('divides the month cost by leads, qualified and won, and says belum ada (null) at 0, never 0', async () => {
    tx.$queryRaw.mockResolvedValue([
      { grp: 'campaign', gid: K1, leads: 10, warm: 4, qualified: 5, won: 0 },
      { grp: 'direct', gid: null, leads: 3, warm: 1, qualified: 1, won: 1 },
      { grp: 'ref', gid: R1, leads: 2, warm: 2, qualified: 2, won: 1 },
      { grp: 'none', gid: null, leads: 4, warm: 0, qualified: 0, won: 0 },
    ]);
    tx.adCampaign.findMany.mockResolvedValue([{ id: K1, code: 'meta-nov', name: 'Meta November' }]);
    tx.referralCode.findMany.mockResolvedValue([{ id: R1, code: 'ab2cde', holderLabel: 'Pak Budi' }]);
    tx.adSpend.groupBy.mockResolvedValue([{ campaignId: K1, _sum: { amountIdr: 2_000_000 } }]);
    const rows = await sourceReport({} as never, ['e'], '2026-11');
    const campaign = rows.find((r) => r.key === `campaign:${K1}`)!;
    expect(campaign).toMatchObject({ label: 'Meta November (meta-nov)', leads: 10, spend: 2_000_000, perLead: 200_000, perQualified: 400_000, perWon: null });
    expect(rows.find((r) => r.key === 'direct:')).toMatchObject({ label: 'Langsung (tanpa kode)', spend: null, perLead: null });
    expect(rows.find((r) => r.key === `ref:${R1}`)!.label).toBe('Referral: Pak Budi (ref-ab2cde)');
    expect(rows.find((r) => r.key === 'none:')!.label).toBe('Tanpa data sumber');
  });
  it('still lists a campaign that was paid for and brought nobody', async () => {
    tx.$queryRaw.mockResolvedValue([]);
    tx.adCampaign.findMany.mockResolvedValue([{ id: K2, code: 'sepi', name: 'Sepi' }]);
    tx.referralCode.findMany.mockResolvedValue([]);
    tx.adSpend.groupBy.mockResolvedValue([{ campaignId: K2, _sum: { amountIdr: 500_000 } }]);
    expect(await sourceReport({} as never, ['e'], '2026-11')).toEqual([expect.objectContaining({ key: `campaign:${K2}`, leads: 0, spend: 500_000, perLead: null })]);
  });
  it('masks the groups under 3 for aggregate access', async () => {
    tx.$queryRaw.mockResolvedValue([
      { grp: 'ref', gid: R1, leads: 2, warm: 2, qualified: 2, won: 1 },
      { grp: 'direct', gid: null, leads: 5, warm: 1, qualified: 1, won: 0 },
    ]);
    tx.adCampaign.findMany.mockResolvedValue([]);
    tx.referralCode.findMany.mockResolvedValue([]);
    tx.adSpend.groupBy.mockResolvedValue([]);
    const rows = await sourceReport({} as never, ['e'], '2026-11', { mask: true });
    expect(rows.find((r) => r.key === `ref:${R1}`)).toMatchObject({ small: true, leads: 0, won: 0 });
    expect(rows.find((r) => r.key === 'direct:')).toMatchObject({ small: false, leads: 5 });
  });
});

describe('maskSmall', () => {
  it('leaves empty rows alone', () => {
    const r = { key: 'k', label: 'x', leads: 0, warm: 0, qualified: 0, won: 0, spend: 1, perLead: null, perQualified: null, perWon: null, small: false };
    expect(maskSmall([r], 3)).toEqual([r]);
  });
});
