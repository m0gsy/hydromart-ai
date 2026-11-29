import { describe, expect, it, vi } from 'vitest';

import { eligiblePartners, exclusion, LATE_BILL_DAYS, LIMIT, whyNotEligible, type PartnerFacts } from './eligible';

const NOW = new Date('2026-12-02T03:00:00Z');
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000);
const ok: PartnerFacts = {
  id: '00000000-0000-4000-8000-000000000001', fullName: 'Mitra Satu', stage: 'ONBOARDING', depotCode: 'BGR-01', onboardedAt: daysAgo(100), phone: '+628111000001',
  marketing: true, lastStopAt: null, hold: false, financeFlag: false, overdueInvoice: false, lateBill: false, lastOfferAt: null, unopenedTwo: false,
};

describe('exclusion', () => {
  it('lets a partner through who ticks every box (ONBOARDING or WON)', () => {
    expect(exclusion(ok, NOW)).toBeNull();
    expect(exclusion({ ...ok, stage: 'WON' }, NOW)).toBeNull();
  });
  it.each([
    ['STAGE', { stage: 'NEGOTIATION' }],
    ['STAGE', { stage: 'LOST' }],
    ['NO_DEPOT', { depotCode: null }],
    ['TOO_NEW', { onboardedAt: daysAgo(89) }],
    ['TOO_NEW', { onboardedAt: null }],
    ['NO_CONSENT', { phone: null }],
    // a partner who never tapped Boleh is NOT eligible: null (never asked) and false (revoked) both refuse
    ['NO_BOLEH', { marketing: null }],
    ['NO_BOLEH', { marketing: false }],
    ['HOLD', { hold: true }],
    ['FINANCE_FLAG', { financeFlag: true }],
    ['OVERDUE', { overdueInvoice: true }],
    ['BILL_LATE', { lateBill: true }],
  ] as const)('refuses %s', (why, over) => {
    expect(exclusion({ ...ok, ...over }, NOW)).toBe(why);
  });
  it('allows exactly 90 days after the depot went live', () => {
    expect(exclusion({ ...ok, onboardedAt: daysAgo(90) }, NOW)).toBeNull();
  });
  it('keeps quiet for 180 days after a STOP, even when the person tapped Boleh again', () => {
    expect(exclusion({ ...ok, lastStopAt: daysAgo(179) }, NOW)).toBe('STOPPED');
    expect(exclusion({ ...ok, lastStopAt: daysAgo(181) }, NOW)).toBeNull();
  });
  it('allows one offer per 90 days', () => {
    expect(exclusion({ ...ok, lastOfferAt: daysAgo(89) }, NOW)).toBe('RECENT_OFFER');
    expect(exclusion({ ...ok, lastOfferAt: daysAgo(91) }, NOW)).toBeNull();
  });
  it('stops for 180 days after two offers nobody opened, and not after one', () => {
    expect(exclusion({ ...ok, lastOfferAt: daysAgo(120), unopenedTwo: true }, NOW)).toBe('UNOPENED');
    expect(exclusion({ ...ok, lastOfferAt: daysAgo(181), unopenedTwo: true }, NOW)).toBeNull();
    expect(exclusion({ ...ok, lastOfferAt: daysAgo(120), unopenedTwo: false }, NOW)).toBeNull();
  });
});

/** A database that answers the one query with these rows (the SQL itself is proven by test/db/ai28-upsell.db.test.ts). */
const dbWith = (rows: object[]) => {
  const tx = { $executeRaw: vi.fn().mockResolvedValue(1), $queryRaw: vi.fn().mockResolvedValue(rows) };
  return { db: { $transaction: (fn: (t: typeof tx) => unknown) => fn(tx) } as never, tx };
};
const row = (p: PartnerFacts) => {
  const { financeFlag, overdueInvoice, lateBill, ...rest } = p;
  return { ...rest, flag: financeFlag, overdue: overdueInvoice, billLate: lateBill };
};
const ENTITY = '3f1e2d4c-8b7a-4f60-9e21-5c4b3a291807';

describe('the query', () => {
  it('lists only the eligible ones, from ONE query', async () => {
    const { db, tx } = dbWith([row(ok), row({ ...ok, id: 'b', hold: true }), row({ ...ok, id: 'c', marketing: null })]);
    const r = await eligiblePartners(db, [ENTITY], NOW);
    expect(r.partners.map((p) => p.id)).toEqual([ok.id]);
    expect(r.capped).toBe(false);
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
  });
  it('says so when the query hit its limit', async () => {
    const rows = Array.from({ length: LIMIT }, (_, i) => row({ ...ok, id: `p${i}`, hold: true }));
    expect((await eligiblePartners(dbWith(rows).db, [ENTITY], NOW)).capped).toBe(true);
  });
  it('asks about one prospect, and a prospect it does not return is not eligible', async () => {
    const one = dbWith([row({ ...ok, overdueInvoice: true })]);
    expect(await whyNotEligible(one.tx as never, ok.id, NOW)).toBe('OVERDUE');
    const none = dbWith([]);
    expect(await whyNotEligible(none.tx as never, ok.id, NOW, '00000000-0000-4000-8000-0000000000a1')).toBe('STAGE');
  });
  it('reads a late partner bill for LATE_BILL_DAYS, not longer', () => {
    expect(LATE_BILL_DAYS).toBe(45);
  });
});
