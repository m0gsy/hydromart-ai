import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';

import { goodPair } from '@/lib/area/test-fixture';
import { uploadMarket } from '@/lib/area/upload';
import { purgeExpired } from '@/lib/crm/purge';
import { createIntake } from '@/lib/leads/intake';
import { withLegalEntities } from '@/lib/legal-entity-scope';
import { describeDb, type FreshDatabase, freshDatabase } from './fresh-db';

// AK-5b on real Postgres: the place text and the BPS match land on the prospect as the app's role, the new columns
// sit behind the same row level security as the rest of the row, and the retention purge takes them with the row.
const A = randomUUID();
const B = randomUUID();
const pair = goodPair();

describeDb('AK-5b: the form place text on real Postgres', () => {
  let db: FreshDatabase;
  beforeAll(async () => {
    db = await freshDatabase();
  }, 180_000);
  afterAll(async () => db?.drop());
  beforeEach(async () => {
    await db.superuser.$executeRawUnsafe('TRUNCATE prospects, crm_legal_entities CASCADE');
  });

  const lead = (phone: string, locationText: string) => ({
    fullName: 'Calon Satu', phone, city: '', province: '', locationText,
    capitalRange: 'UNKNOWN' as const, locationOwnership: 'RENTED' as const, startPlan: 'UNDECIDED' as const, src: null,
  });
  const files = () => ({ csv: new Blob([pair.csv]), meta: new Blob([JSON.stringify(pair.meta)]), laporan: new Blob([JSON.stringify(pair.report)]) });
  const mine = (entity: string) => withLegalEntities(db.app, [entity], (tx) => tx.prospect.findMany());

  it('stores the text, the matched kab/kota, province and kecamatan (the dataset fixture holds kecamatan 3171010)', async () => {
    const up = await uploadMarket(db.app, { sub: randomUUID(), role: 'DIREKTUR' }, { read: true, manage: true, stop: true, role: 'DIREKTUR' }, files());
    expect(up).toMatchObject({ ok: true });
    expect(await createIntake(db.app, A, lead('+6281234567811', 'Contoh Satu, Kota Jakarta Selatan') as never)).toMatchObject({ status: 'created' });
    expect(await mine(A)).toMatchObject([
      { locationText: 'Contoh Satu, Kota Jakarta Selatan', city: 'Kota Jakarta Selatan', province: 'DKI Jakarta', districtCode: '3171010', districtName: 'Kecamatan Contoh Satu', locationOwnership: 'RENTED' },
    ]);
  });

  it('an unmatched text keeps the text and a non-empty city, with no province or kecamatan', async () => {
    await createIntake(db.app, A, lead('+6281234567812', 'Desa Antah, Kab. Berantah') as never);
    expect(await mine(A)).toMatchObject([{ locationText: 'Desa Antah, Kab. Berantah', city: 'Kab. Berantah', province: null, districtCode: null, districtName: null }]);
  });

  it('the new columns follow the row level policy: another entity sees none of them, and cannot write them in', async () => {
    await createIntake(db.app, A, lead('+6281234567813', 'Setu, Kab. Bekasi') as never);
    expect(await mine(B)).toEqual([]);
    const data = { fullName: 'X Y', city: 'Z', source: 'OTHER' as const, picAccountId: randomUUID(), createdBy: randomUUID(), locationText: 'Setu, Kab. Bekasi' };
    await expect(withLegalEntities(db.app, [A], (tx) => tx.prospect.create({ data: { ...data, legalEntityId: B } }))).rejects.toThrow(/row-level security/);
  });

  it('the retention purge deletes the row with its place text', async () => {
    await createIntake(db.app, A, lead('+6281234567814', 'Setu, Kab. Bekasi') as never);
    await db.superuser.$executeRawUnsafe(`UPDATE prospects SET stage = 'LOST', lost_at = now() - interval '13 months', created_at = now() - interval '14 months'`);
    expect(await purgeExpired(db.app)).toBe(1);
    expect(await db.superuser.prospect.count({ where: { locationText: { not: null } } })).toBe(0);
  });
});
