import { describe, expect, it, vi } from 'vitest';

import { applyHoldChange, isDepotOnHold } from './hold';

const DEPOT = '00000000-0000-4000-8000-000000000001';

describe('isDepotOnHold', () => {
  const dbWith = (row: { status: 'ACTIVE' | 'ENDED' } | null) => ({ depotHoldState: { findUnique: vi.fn().mockResolvedValue(row) } }) as never;
  it('is UNKNOWN with no row, HELD while ACTIVE and NOT_HELD once ENDED', async () => {
    expect(await isDepotOnHold(dbWith(null), DEPOT)).toBe('UNKNOWN');
    expect(await isDepotOnHold(dbWith({ status: 'ACTIVE' }), DEPOT)).toBe('HELD');
    expect(await isDepotOnHold(dbWith({ status: 'ENDED' }), DEPOT)).toBe('NOT_HELD');
  });
  it('looks the depot up lowercase', async () => {
    const db = dbWith(null);
    await isDepotOnHold(db, DEPOT.toUpperCase());
    expect((db as never as { depotHoldState: { findUnique: ReturnType<typeof vi.fn> } }).depotHoldState.findUnique).toHaveBeenCalledWith({ where: { depotId: DEPOT }, select: { status: true } });
  });
});

describe('applyHoldChange', () => {
  it('answers whether the upsert wrote a row (an older or equal event writes none)', async () => {
    const q = vi.fn().mockResolvedValueOnce([{ depot_id: DEPOT }]).mockResolvedValueOnce([]);
    const db = { $queryRaw: q } as never;
    const e = { depotId: DEPOT, status: 'ACTIVE', changedAt: '2026-11-27T01:00:00.000Z' };
    expect(await applyHoldChange(db, e)).toBe(true);
    expect(await applyHoldChange(db, e)).toBe(false);
    expect(q.mock.calls[0]![0].join('?')).toContain('WHERE EXCLUDED.changed_at > depot_hold_states.changed_at');
  });
});
