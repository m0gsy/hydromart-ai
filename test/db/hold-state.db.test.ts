import { afterAll, beforeAll, expect, it } from 'vitest';
import { applyHoldChange, isDepotOnHold } from '@/lib/depot/hold';
import { describeDb, freshDatabase, type FreshDatabase } from './fresh-db';

const DEPOT = '00000000-0000-4000-8000-0000000000d1';
let db: FreshDatabase;

describeDb('the depot hold state on Postgres', () => {
  beforeAll(async () => {
    db = await freshDatabase();
  }, 180_000);
  afterAll(async () => db?.drop());

  it('is UNKNOWN before any event, then follows the newest event whatever the arrival order', async () => {
    expect(await isDepotOnHold(db.app, DEPOT)).toBe('UNKNOWN');
    expect(await applyHoldChange(db.app, { depotId: DEPOT, status: 'ACTIVE', changedAt: '2026-11-27T03:00:00.000Z' })).toBe(true);
    expect(await isDepotOnHold(db.app, DEPOT)).toBe('HELD');
    // The ENDED of 04:00 arrives first on another path; the older ACTIVE replay and an equal one change nothing.
    expect(await applyHoldChange(db.app, { depotId: DEPOT, status: 'ENDED', changedAt: '2026-11-27T04:00:00.000Z' })).toBe(true);
    expect(await applyHoldChange(db.app, { depotId: DEPOT, status: 'ACTIVE', changedAt: '2026-11-27T03:00:00.000Z' })).toBe(false);
    expect(await applyHoldChange(db.app, { depotId: DEPOT, status: 'ACTIVE', changedAt: '2026-11-27T04:00:00.000Z' })).toBe(false);
    expect(await isDepotOnHold(db.app, DEPOT)).toBe('NOT_HELD');
  });
});
