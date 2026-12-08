import { readFileSync } from 'node:fs';

import { describe, expect, it, vi } from 'vitest';

import { claimSiteCleared, SITE_RISK_STATEMENT, SITE_RISK_VERSION, siteRiskEligible } from './rules';
import { acceptSiteRisk, revokeSiteRisk } from './service';

const ID = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const OWNER = { sub: ID(2), role: 'SUPER_ADMIN' };
const APPROVER = { sub: ID(3), role: 'SUPER_ADMIN' };
const owner = { read: true, manage: true, stop: true, role: 'SUPER_ADMIN' };
const direksi = { read: true, manage: true, stop: true, role: 'DIREKTUR' };
const NOW = new Date('2026-12-10T03:00:00Z');
const APPROVED_AT = new Date('2026-12-01T00:00:00Z');

type Row = Record<string, unknown>;
const claim = (over: Row = {}): Row => ({
  id: ID(5), status: 'APPROVED', category: 'HARGA', sourceKind: 'DOKUMEN', figureKey: 'paket.owner.harga', validTo: null,
  approvedBy: APPROVER.sub, approvedAt: APPROVED_AT, siteRisk: [], legalItems: [], ...over,
});
function fakeDb(c: Row | null) {
  const writes: Row[] = [];
  const tx = {
    $queryRaw: vi.fn(async () => []),
    claim: { findUnique: vi.fn(async () => c) },
    claimSiteRisk: {
      updateMany: vi.fn(async ({ data }: { data: Row }) => (writes.push({ revoke: data }), { count: ((c?.siteRisk as Row[]) ?? []).length })),
      create: vi.fn(async ({ data }: { data: Row }) => writes.push({ create: data })),
    },
  };
  return { db: { ...tx, $transaction: async (fn: (t: typeof tx) => unknown) => fn(tx) } as never, writes };
}
const risk = (over: Row = {}) => ({ statementVersion: SITE_RISK_VERSION, claimApprovedAt: APPROVED_AT, revokedAt: null, ...over });
const review = (outcome: string) => ({ outcome, review: { reviewedOn: '2026-12-02', recordedAt: new Date('2026-12-02T00:00:00Z'), validUntil: null } });

describe('claimSiteCleared (twin of claim_site_cleared)', () => {
  it('counts a lawyer clearance, or no review plus a current acceptance, and nothing else', () => {
    expect(claimSiteCleared('CLEARED', [], APPROVED_AT)).toBe(true);
    expect(claimSiteCleared('NONE', [risk()], APPROVED_AT)).toBe(true);
    expect(claimSiteCleared('NONE', [], APPROVED_AT)).toBe(false);
    expect(claimSiteCleared('NONE', [risk({ revokedAt: NOW })], APPROVED_AT)).toBe(false);
    expect(claimSiteCleared('NONE', [risk({ statementVersion: '2026-11-01' })], APPROVED_AT)).toBe(false);
    expect(claimSiteCleared('NONE', [risk()], new Date('2026-12-02T00:00:00Z'))).toBe(false);
    for (const s of ['CHANGES', 'NOT_CLEARED', 'EXPIRED'] as const) expect(claimSiteCleared(s, [risk()], APPROVED_AT), s).toBe(false);
  });
  it('is pinned to the migration: version and statement', () => {
    const sql = readFileSync('prisma/migrations/20261223100000_site_claim_owner_risk/migration.sql', 'utf8');
    expect(sql.split(`'${SITE_RISK_VERSION}'`).length - 1).toBeGreaterThanOrEqual(3);
    expect(SITE_RISK_STATEMENT).toMatch(/bukan janji hasil usaha/);
  });
  it('is eligible only for KEMITRAAN or a HARGA figure, never KEUANGAN or an HQ assumption', () => {
    expect(siteRiskEligible({ category: 'KEMITRAAN', sourceKind: 'DOKUMEN' })).toBe(true);
    expect(siteRiskEligible({ category: 'HARGA', sourceKind: 'PROSPEKTUS', figureKey: 'a.b.c' })).toBe(true);
    expect(siteRiskEligible({ category: 'HARGA', sourceKind: 'DOKUMEN' })).toBe(false); // not legal-required
    expect(siteRiskEligible({ category: 'KEUANGAN', sourceKind: 'PROSPEKTUS', figureKey: 'a.b.c' })).toBe(false);
    expect(siteRiskEligible({ category: 'KEMITRAAN', sourceKind: 'ASUMSI_HQ' })).toBe(false);
  });
});

describe('acceptSiteRisk and revokeSiteRisk', () => {
  it('records the acceptance with the claim\'s approval snapshot, for a SUPER_ADMIN other than the approver', async () => {
    const f = fakeDb(claim());
    expect(await acceptSiteRisk(f.db, OWNER, owner, ID(5), true, NOW)).toEqual({ ok: true, done: 'RISK_ACCEPTED', id: ID(5) });
    expect(f.writes.at(-1)).toEqual({ create: { claimId: ID(5), acceptedBy: OWNER.sub, acceptedAt: NOW, statementVersion: SITE_RISK_VERSION, claimApprovedAt: APPROVED_AT } });
  });

  it('refuses each thing it must refuse', async () => {
    const go = (c: Row | null, who = OWNER, access = owner, agreed = true) => acceptSiteRisk(fakeDb(c).db, who, access, ID(5), agreed, NOW);
    expect(await go(claim(), { sub: OWNER.sub, role: 'DIREKTUR' }, direksi)).toEqual({ ok: false, error: 'NOT_ALLOWED' });
    expect(await go(claim(), OWNER, owner, false)).toEqual({ ok: false, error: 'RISK_AGREE' });
    expect(await go(null)).toEqual({ ok: false, error: 'NO_CLAIM' });
    expect(await go(claim({ category: 'KEUANGAN', sourceKind: 'PROSPEKTUS' }))).toEqual({ ok: false, error: 'RISK_KIND' });
    expect(await go(claim({ sourceKind: 'ASUMSI_HQ' }))).toEqual({ ok: false, error: 'RISK_KIND' });
    expect(await go(claim({ status: 'DRAFT' }))).toEqual({ ok: false, error: 'RISK_KIND' });
    expect(await go(claim({ validTo: '2026-12-09' }))).toEqual({ ok: false, error: 'RISK_KIND' });
    for (const o of ['CLEARED', 'NOT_CLEARED', 'CLEARED_WITH_CHANGES']) expect(await go(claim({ legalItems: [review(o)] })), o).toEqual({ ok: false, error: 'RISK_REVIEWED' });
    expect(await go(claim({ approvedBy: OWNER.sub }))).toEqual({ ok: false, error: 'SAME_PERSON' });
    expect(await go(claim({ siteRisk: [risk()] }))).toEqual({ ok: false, error: 'RISK_ALREADY' });
  });

  it('closes a stale (older statement) acceptance before recording a new one', async () => {
    const f = fakeDb(claim({ siteRisk: [risk({ statementVersion: '2026-11-01' })] }));
    expect(await acceptSiteRisk(f.db, OWNER, owner, ID(5), true, NOW)).toMatchObject({ ok: true });
    expect(f.writes.map((w) => Object.keys(w)[0])).toEqual(['revoke', 'create']);
  });

  it('revokes only for a SUPER_ADMIN and only when there is something to revoke', async () => {
    expect(await revokeSiteRisk(fakeDb(claim()).db, OWNER, direksi, ID(5), NOW)).toEqual({ ok: false, error: 'NOT_ALLOWED' });
    expect(await revokeSiteRisk(fakeDb(claim()).db, OWNER, owner, ID(5), NOW)).toEqual({ ok: false, error: 'RISK_NONE' });
    expect(await revokeSiteRisk(fakeDb(claim({ siteRisk: [risk()] })).db, OWNER, owner, ID(5), NOW)).toEqual({ ok: true, done: 'RISK_REVOKED', id: ID(5) });
  });
});
