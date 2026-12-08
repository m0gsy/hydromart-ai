import { describe, expect, it, vi } from 'vitest';

import type { PrismaClient } from '@/generated/prisma/client';

import { signToken } from './link';
import { acceptQuote, openQuote } from './public';

const SECRET = 's'.repeat(40);
const ENV = { DOC_LINKS_MODE: 'on', DOC_LINK_SECRET: SECRET };
const ID = '00000000-0000-4000-8000-000000000001';
const CLAIM = '00000000-0000-4000-8000-0000000000c1';
const AT = new Date('2026-12-10T03:00:00Z'); // 10 Dec, WIB

const quote = (over: Record<string, unknown> = {}) => ({
  id: ID, prospectId: '00000000-0000-4000-8000-000000000002', legalEntityId: '00000000-0000-4000-8000-000000000003', kind: 'QUOTE', status: 'SENT',
  claimIds: [CLAIM], linkVersion: 1, validUntil: '2026-12-20', lockedAt: null, wrongTries: 0, openCount: 0, firstOpenedAt: null, acceptedAt: null,
  snapshotSha256: 'a'.repeat(64), ...over,
});
const claimRow = { id: CLAIM, text: 'x', category: 'LAYANAN', figureKey: null, validFrom: '2026-01-01', validTo: null, sourceKind: 'PROSPEKTUS', sourceRef: 'v1', prospectusVersion: null, legalItems: [], siteRisk: [], approvedAt: null };

function fake(row: ReturnType<typeof quote> | null, o: { claims?: unknown[]; phones?: string[]; entity?: string | null } = {}) {
  const update = vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({ ...row, ...data }));
  const create = vi.fn(async () => ({}));
  const tx = {
    $executeRaw: vi.fn(),
    $queryRaw: vi.fn(async () => []),
    quote: { findUnique: vi.fn(async () => row), update },
    claim: { findMany: vi.fn(async () => o.claims ?? [claimRow]) },
    prospectPhone: { findMany: vi.fn(async () => (o.phones ?? ['+6281234567890']).map((e164) => ({ e164 }))) },
    prospectHistory: { create },
  };
  const db = { $queryRaw: vi.fn(async () => [{ e: o.entity === undefined ? '00000000-0000-4000-8000-0000000000e1' : o.entity }]), $transaction: vi.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)) };
  return { db: db as unknown as PrismaClient, update, create, db_: db };
}
const token = (v = 1) => signToken(ID, v, ENV)!;

describe('openQuote', () => {
  it('shows a live quote and counts the open', async () => {
    const f = fake(quote());
    const r = await openQuote(f.db, token(), AT, true, ENV);
    expect(r.kind).toBe('OK');
    expect(f.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ lastOpenedAt: AT, firstOpenedAt: AT }) }));
  });
  it('does not count when told not to', async () => {
    const f = fake(quote());
    await openQuote(f.db, token(), AT, false, ENV);
    expect(f.update).not.toHaveBeenCalled();
  });
  it('answers GONE for off, malformed, unknown, revoked, locked and expired alike', async () => {
    expect((await openQuote(fake(quote()).db, token(), AT, true, {})).kind).toBe('GONE');
    expect((await openQuote(fake(quote()).db, 'nope', AT, true, ENV)).kind).toBe('GONE');
    expect((await openQuote(fake(null, { entity: null }).db, token(), AT, true, ENV)).kind).toBe('GONE');
    expect((await openQuote(fake(null).db, token(), AT, true, ENV)).kind).toBe('GONE');
    expect((await openQuote(fake(quote({ linkVersion: 2 })).db, token(1), AT, true, ENV)).kind).toBe('GONE');
    expect((await openQuote(fake(quote({ lockedAt: AT })).db, token(), AT, true, ENV)).kind).toBe('GONE');
    expect((await openQuote(fake(quote({ validUntil: '2026-12-09' })).db, token(), AT, true, ENV)).kind).toBe('GONE');
    expect((await openQuote(fake(quote({ status: 'DRAFT' })).db, token(), AT, true, ENV)).kind).toBe('GONE');
    expect((await openQuote(fake(quote({ status: 'EXPIRED' })).db, token(), AT, true, ENV)).kind).toBe('GONE');
  });
  it('shows the fixed withdrawn page for a withdrawn quote', async () => {
    expect(await openQuote(fake(quote({ status: 'WITHDRAWN' })).db, token(), AT, true, ENV)).toEqual({ kind: 'WITHDRAWN', justNow: false });
  });
  it('withdraws the quote when a cited claim is no longer live, with a history row', async () => {
    const f = fake(quote(), { claims: [] });
    expect(await openQuote(f.db, token(), AT, true, ENV)).toEqual({ kind: 'WITHDRAWN', justNow: true });
    expect(f.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: 'WITHDRAWN', withdrawReason: 'CLAIM_WITHDRAWN', withdrawnAt: AT }) }));
    expect(f.create).toHaveBeenCalledTimes(1);
  });
  it('keeps an accepted quote readable for 180 days, not longer', async () => {
    const accepted = (days: number) => quote({ status: 'ACCEPTED', validUntil: '2026-01-01', acceptedAt: new Date(AT.getTime() - days * 86_400_000) });
    expect((await openQuote(fake(accepted(179)).db, token(), AT, true, ENV)).kind).toBe('OK');
    expect((await openQuote(fake(accepted(181)).db, token(), AT, true, ENV)).kind).toBe('GONE');
  });
});

describe('acceptQuote', () => {
  it('records the receipt for the right last four digits', async () => {
    const f = fake(quote());
    expect(await acceptQuote(f.db, token(), '  Budi   Santoso ', '7890', AT, ENV)).toBe('OK');
    expect(f.update).toHaveBeenCalledWith(expect.objectContaining({ data: { status: 'ACCEPTED', acceptedAt: AT, acceptedName: 'Budi Santoso' } }));
    expect(f.create).toHaveBeenCalledWith({ data: expect.objectContaining({ prospectId: '00000000-0000-4000-8000-000000000002', legalEntityId: '00000000-0000-4000-8000-000000000003' }) });
  });
  it('is idempotent once accepted', async () => {
    const f = fake(quote({ status: 'ACCEPTED', acceptedAt: AT }));
    expect(await acceptQuote(f.db, token(), 'Budi Santoso', '7890', AT, ENV)).toBe('OK');
    expect(f.update).not.toHaveBeenCalled();
  });
  it('counts a wrong try and locks at the fifth', async () => {
    const f = fake(quote({ wrongTries: 1 }));
    expect(await acceptQuote(f.db, token(), 'Budi Santoso', '0000', AT, ENV)).toBe('WRONG');
    expect(f.update).toHaveBeenCalledWith(expect.objectContaining({ data: { wrongTries: 2 } }));
    const g = fake(quote({ wrongTries: 4 }));
    expect(await acceptQuote(g.db, token(), 'Budi Santoso', '0000', AT, ENV)).toBe('LOCKED');
    expect(g.update).toHaveBeenCalledWith(expect.objectContaining({ data: { wrongTries: 5, lockedAt: AT } }));
  });
  it('refuses a short name or a malformed number without counting a try', async () => {
    for (const [name, digits] of [['B', '7890'], ['Budi Santoso', '789'], ['Budi Santoso', 'abcd'], [5, '7890'], ['Budi Santoso', 7890]] as const) {
      const f = fake(quote());
      expect(await acceptQuote(f.db, token(), name, digits, AT, ENV)).toBe('INVALID');
      expect(f.update).not.toHaveBeenCalled();
    }
  });
  it('is GONE for an expired, withdrawn, locked or revoked quote', async () => {
    for (const row of [quote({ validUntil: '2026-12-09' }), quote({ status: 'WITHDRAWN' }), quote({ lockedAt: AT }), quote({ linkVersion: 2 })]) {
      expect(await acceptQuote(fake(row).db, token(), 'Budi Santoso', '7890', AT, ENV)).toBe('GONE');
    }
  });
});
