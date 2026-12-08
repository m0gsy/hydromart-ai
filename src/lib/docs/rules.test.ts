import { describe, expect, it } from 'vitest';

import type { LiveClaim } from '@/lib/claims/read';

import { buildSnapshot, defaultValidDays, earliestSignOn, nextNumber, quoteProblem, snapshotClaimIds, snapshotHash, templateBlocks, templateChecks, type SnapshotItem } from './rules';

const CLAIM = '00000000-0000-4000-8000-000000000001';
const live = (over: Partial<LiveClaim> = {}): LiveClaim => ({
  id: CLAIM, text: 'Paket Owner memakai modal Rp100.000.000.', category: 'KEUANGAN', figureKey: 'paket.owner.modal', validFrom: '2026-01-01', validTo: null,
  sourceLabel: 'Prospektus: v1', prospectusLabel: 'v1', legal: 'CLEARED', siteCleared: true, ...over,
});
const figure = (over: Partial<Extract<SnapshotItem, { claimId: string }>> = {}): SnapshotItem => ({ type: 'FIGURE', claimId: CLAIM, figureKey: 'paket.owner.modal', text: 'x', sourceLabel: 'Prospektus: v1', prospectusLabel: 'v1', validTo: null, ...over });
const base = { stage: 'PRESENTATION', handover: { versionLabel: 'v1', handedOn: '2026-12-01' }, items: [figure()], note: null, validDays: 14, today: '2026-12-10' };

describe('templateBlocks', () => {
  it('keeps the six block types and refuses FAQ and CTA', () => {
    expect(templateBlocks([{ type: 'PARAGRAPH', text: 'Halo.' }, { type: 'FIGURE', figureKey: 'a.b.c' }])).toHaveLength(2);
    expect(templateBlocks([{ type: 'CTA', kind: 'WA' }])).toBeNull();
    expect(templateBlocks([{ type: 'FAQ', items: [] }])).toBeNull();
    expect(templateBlocks('x')).toBeNull();
  });
});

describe('templateChecks', () => {
  it('passes a number that comes from a cited claim and fails a typed one', () => {
    const cited = [{ id: CLAIM, text: 'Modal Rp100.000.000.', status: 'APPROVED' as const, validFrom: '2026-01-01', validTo: null, figureKey: 'paket.owner.modal' }];
    const ok = templateChecks({ title: 'Penawaran paket', blocks: [{ type: 'FIGURE', figureKey: 'paket.owner.modal' }] }, cited, '2026-12-10');
    expect(ok).toEqual({ claims: true, wording: true, numbers: true });
    const typed = templateChecks({ title: 'Penawaran paket', blocks: [{ type: 'PARAGRAPH', text: 'Hanya Rp5.000.000 per bulan.' }, { type: 'CLAIM', claimId: CLAIM }] }, cited, '2026-12-10');
    expect(typed.numbers).toBe(false);
    expect(templateChecks({ title: 'Pasti untung', blocks: [] }, [], '2026-12-10').wording).toBe(false);
  });
});

describe('buildSnapshot', () => {
  it('resolves a claim by id and a figure by its key, and nothing else', () => {
    const items = buildSnapshot([{ type: 'HEADING', level: 2, text: 'Paket' }, { type: 'CLAIM', claimId: CLAIM }, { type: 'FIGURE', figureKey: 'paket.owner.modal' }, { type: 'LIST', items: ['a'] }], [live()]);
    expect(items?.map((i) => i.type)).toEqual(['HEADING', 'CLAIM', 'FIGURE', 'LIST']);
    expect(snapshotClaimIds(items!)).toEqual([CLAIM]);
    expect(buildSnapshot([{ type: 'FIGURE', figureKey: 'lain.lagi.x' }], [live()])).toBeNull();
    expect(buildSnapshot([{ type: 'CTA', kind: 'WA' }], [live()])).toBeNull();
  });
  it('hashes the same document to the same value and a changed note to another', () => {
    const items = [figure()];
    expect(snapshotHash(items, 'v1', null)).toBe(snapshotHash(items, 'v1', null));
    expect(snapshotHash(items, 'v1', null)).toMatch(/^[0-9a-f]{64}$/);
    expect(snapshotHash(items, 'v1', 'Terima kasih.')).not.toBe(snapshotHash(items, 'v1', null));
    expect(snapshotHash(items, 'v2', null)).not.toBe(snapshotHash(items, 'v1', null));
  });
});

describe('quoteProblem', () => {
  it('accepts a quote that follows the handed-over prospectus', () => {
    expect(quoteProblem(base)).toBeNull();
  });
  it('skips the stage rule for an offer to an active partner (the eligibility query is theirs), not the handover rule', () => {
    expect(quoteProblem({ ...base, stage: 'ONBOARDING', upsell: true })).toBeNull();
    expect(quoteProblem({ ...base, stage: 'ONBOARDING' })).toEqual({ error: 'STAGE' });
    expect(quoteProblem({ ...base, stage: 'WON', upsell: true, handover: null })).toEqual({ error: 'NO_ACTIVE_PROSPECTUS' });
  });
  it('refuses a stage before QUALIFIED, a lost one, and a missing handover', () => {
    expect(quoteProblem({ ...base, stage: 'NEW' })).toEqual({ error: 'STAGE' });
    expect(quoteProblem({ ...base, stage: 'LOST' })).toEqual({ error: 'STAGE' });
    expect(quoteProblem({ ...base, handover: null })).toEqual({ error: 'NO_ACTIVE_PROSPECTUS' });
  });
  it('refuses a note with a digit, a forbidden word, or too long, and a validity that is not 7, 14 or 30', () => {
    expect(quoteProblem({ ...base, note: 'Sampai 5 hari.' })).toEqual({ error: 'BAD_NOTE' });
    expect(quoteProblem({ ...base, note: 'Pasti untung besar.' })).toEqual({ error: 'BAD_NOTE' });
    expect(quoteProblem({ ...base, note: 'a'.repeat(201) })).toEqual({ error: 'BAD_NOTE' });
    expect(quoteProblem({ ...base, note: 'Terima kasih sudah berdiskusi.' })).toBeNull();
    expect(quoteProblem({ ...base, validDays: 10 })).toEqual({ error: 'BAD_DAYS' });
  });
  it('refuses a figure that follows another prospectus version, with both labels', () => {
    expect(quoteProblem({ ...base, items: [figure({ prospectusLabel: 'v0' })] })).toEqual({ error: 'LABEL_MISMATCH', labels: ['v0', 'v1'] });
    expect(quoteProblem({ ...base, items: [figure({ prospectusLabel: null })] })).toBeNull();
  });
  it('refuses a claim that ends within 7 days of the end of the validity', () => {
    // today 2026-12-10 + 14 = 2026-12-24; the claim must reach 2026-12-31.
    expect(quoteProblem({ ...base, items: [figure({ validTo: '2026-12-30' })] })).toEqual({ error: 'CLAIM_ENDS_SOON', on: '2026-12-30' });
    expect(quoteProblem({ ...base, items: [figure({ validTo: '2026-12-31' })] })).toBeNull();
    expect(quoteProblem({ ...base, validDays: 7, items: [figure({ validTo: '2026-12-24' })] })).toBeNull();
  });
});

describe('dates and numbers', () => {
  it('signs no earlier than 14 days after the handover, and numbers a kind from 1', () => {
    expect(earliestSignOn('2026-12-01')).toBe('2026-12-15');
    expect(nextNumber([])).toBe(1);
    expect(nextNumber([1, 3, 2])).toBe(4);
    expect([undefined, 7, 10, 14, 29, 30].map(defaultValidDays)).toEqual([14, 7, 7, 14, 14, 30]);
  });
});
