import { afterEach, describe, expect, it, vi } from 'vitest';

import { claimUsage } from './usage';
import { figureFor, liveClaims } from './read';

type Row = Record<string, unknown>;
const base = (over: Row = {}): Row => ({
  id: 'c1',
  text: 'Modal paket owner Rp100 juta.',
  category: 'KEUANGAN',
  figureKey: 'paket.owner.modal',
  status: 'APPROVED',
  validFrom: '2026-12-01',
  validTo: null,
  sourceKind: 'PROSPEKTUS',
  sourceRef: 'Prospektus bagian 4',
  prospectusVersion: { label: '2026-12' },
  legalItems: [],
  siteRisk: [],
  approvedAt: new Date('2026-12-01T00:00:00Z'),
  createdBy: 'must-not-leak',
  approvedBy: 'must-not-leak',
  ...over,
});
const cleared = { outcome: 'CLEARED', review: { reviewedOn: '2026-12-01', recordedAt: new Date('2026-12-01T00:00:00Z'), validUntil: null } };

/** A claim table that applies the where of liveClaims the way the database would. */
function db(rows: Row[]) {
  const claim = {
    findMany: async ({ where }: { where: Row }) =>
      rows.filter((r) => {
        const w = where as { status: string; validFrom: { lte: string }; OR: [unknown, { validTo: { gte: string } }]; id?: { in: string[] }; figureKey?: { in: string[] }; category?: { in: string[] } };
        const day = w.validFrom.lte;
        return (
          r.status === w.status && (r.validFrom as string) <= day && (r.validTo === null || (r.validTo as string) >= w.OR[1].validTo.gte) &&
          (!w.id || w.id.in.includes(r.id as string)) && (!w.figureKey || w.figureKey.in.includes(r.figureKey as string)) && (!w.category || w.category.in.includes(r.category as string))
        );
      }),
  };
  return { claim } as never;
}

describe('liveClaims', () => {
  const day = '2026-12-05';
  it('returns only approved claims valid on the day, withdrawn and expired and not yet valid ones left out', async () => {
    const rows = [
      base({ id: 'ok', legalItems: [cleared] }),
      base({ id: 'withdrawn', status: 'WITHDRAWN' }),
      base({ id: 'draft', status: 'DRAFT' }),
      base({ id: 'expired', validTo: '2026-12-04' }),
      base({ id: 'future', validFrom: '2026-12-06' }),
      base({ id: 'lastday', validTo: '2026-12-05', legalItems: [cleared] }),
    ];
    expect((await liveClaims(db(rows), { day, legal: 'ANY' })).map((c) => c.id).sort()).toEqual(['lastday', 'ok']);
  });

  it('holds back a legal-required claim that is not cleared when asked for cleared ones, and lets the other kinds through', async () => {
    const rows = [
      base({ id: 'none' }),
      base({ id: 'cleared', legalItems: [cleared] }),
      base({ id: 'expired', legalItems: [{ ...cleared, review: { ...cleared.review, validUntil: '2026-12-04' } }] }),
      base({ id: 'changes', legalItems: [{ ...cleared, outcome: 'CLEARED_WITH_CHANGES' }] }),
      base({ id: 'produk', category: 'PRODUK', figureKey: null, sourceKind: 'DOKUMEN', prospectusVersion: null }),
    ];
    expect((await liveClaims(db(rows), { day, legal: 'CLEARED' })).map((c) => c.id).sort()).toEqual(['cleared', 'produk']);
    const all = await liveClaims(db(rows), { day, legal: 'ANY' });
    expect(all.map((c) => [c.id, c.legal])).toEqual(expect.arrayContaining([['none', 'NONE'], ['expired', 'EXPIRED'], ['changes', 'CHANGES'], ['cleared', 'CLEARED']]));
  });

  it('filters by id, figure key and category, and never returns who wrote or approved a claim', async () => {
    const rows = [base({ id: 'a', legalItems: [cleared] }), base({ id: 'b', figureKey: 'paket.owner.bagi_hasil', legalItems: [cleared] }), base({ id: 'c', category: 'HARGA', legalItems: [cleared] })];
    expect((await liveClaims(db(rows), { day, legal: 'ANY', ids: ['a'] })).map((c) => c.id)).toEqual(['a']);
    expect((await liveClaims(db(rows), { day, legal: 'ANY', figureKeys: ['paket.owner.bagi_hasil'] })).map((c) => c.id)).toEqual(['b']);
    expect((await liveClaims(db(rows), { day, legal: 'ANY', categories: ['HARGA'] })).map((c) => c.id)).toEqual(['c']);
    const [one] = await liveClaims(db(rows), { day, legal: 'ANY', ids: ['a'] });
    expect(one).toEqual({
      id: 'a', text: 'Modal paket owner Rp100 juta.', category: 'KEUANGAN', figureKey: 'paket.owner.modal', validFrom: '2026-12-01', validTo: null,
      sourceLabel: 'Prospektus: Prospektus bagian 4', prospectusLabel: '2026-12', legal: 'CLEARED', siteCleared: true,
    });
    expect(JSON.stringify(one)).not.toContain('must-not-leak');
  });

  it('gives the figure of a key on a day, cleared by default, or null', async () => {
    const rows = [base({ id: 'a' })];
    expect(await figureFor(db(rows), 'paket.owner.modal', day)).toBeNull();
    expect((await figureFor(db(rows), 'paket.owner.modal', day, 'ANY'))?.id).toBe('a');
    expect(await figureFor(db(rows), 'paket.lain', day, 'ANY')).toBeNull();
  });
});

describe('claimUsage', () => {
  it('lists the posts citing a claim, live ones first, then by day', async () => {
    const cite = (id: string, status: string, scheduledOn: string) => ({ content: { id, title: `Naskah ${id}`, status, scheduledOn } });
    const rows = [cite('p1', 'DRAFT', '2026-12-01'), cite('p2', 'TAYANG', '2026-12-09'), cite('p3', 'APPROVED', '2026-12-03'), cite('p4', 'REJECTED', '2026-11-30')];
    const calls: unknown[] = [];
    const fake = { contentClaim: { findMany: async (a: unknown) => (calls.push(a), rows) } } as never;
    const usage = await claimUsage(fake, 'c1');
    expect(usage.map((u) => [u.refId, u.live])).toEqual([['p3', true], ['p2', true], ['p4', false], ['p1', false]]);
    expect(usage[0]).toMatchObject({ surface: 'KONTEN', label: 'Naskah p3', href: '/konten/p3', day: '2026-12-03', status: 'APPROVED' });
    expect(calls[0]).toMatchObject({ where: { claimId: 'c1' } });
  });
  it('is empty for a claim nobody cites', async () => {
    expect(await claimUsage({ contentClaim: { findMany: async () => [] } } as never, 'c1')).toEqual([]);
  });
});

describe('claimUsage for ads (AI-30c)', () => {
  afterEach(() => vi.unstubAllEnvs());
  const ad = (status: string, claim: { status: string; validTo: string | null }) => ({ claim, variant: { id: 'v1', campaignId: 'k1', headline: 'Jadi calon mitra', status, planStart: '2026-12-10' } });
  const fake = (rows: unknown[]) => ({ contentClaim: { findMany: async () => [] }, adVariantClaim: { findMany: async () => rows } }) as never;

  it('lists nothing and does not query while ADS_ENABLED is blank', async () => {
    expect(await claimUsage({ contentClaim: { findMany: async () => [] } } as never, 'c1')).toEqual([]);
  });

  it('lists a live ad, and tells to stop it in Meta when its claim was withdrawn or has run out', async () => {
    vi.stubEnv('ADS_ENABLED', 'true');
    expect((await claimUsage(fake([ad('LIVE', { status: 'APPROVED', validTo: null })]), 'c1'))[0]).toMatchObject({ surface: 'IKLAN', label: 'Jadi calon mitra', href: '/iklan/k1/varian/v1', live: true });
    expect((await claimUsage(fake([ad('LIVE', { status: 'WITHDRAWN', validTo: null })]), 'c1'))[0]!.label).toBe('Hentikan iklan ini di Meta: Jadi calon mitra');
    expect((await claimUsage(fake([ad('LIVE', { status: 'APPROVED', validTo: '2020-01-01' })]), 'c1'))[0]!.label).toMatch(/^Hentikan iklan ini di Meta/);
    expect((await claimUsage(fake([ad('ENDED', { status: 'WITHDRAWN', validTo: null })]), 'c1'))[0]).toMatchObject({ label: 'Jadi calon mitra', live: false });
  });
});

