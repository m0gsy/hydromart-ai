import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';

import type { PrismaClient } from '@/generated/prisma/client';
import type { TeamAccess } from '@/lib/agents/rules';
import { saveAssumptions } from '@/lib/area/control';
import { getAssumptions, getCompetitors, getCurrentDataset, getMarketRows, versionHistory } from '@/lib/area/read';
import { parseMarketFiles } from '@/lib/area/market-file';
import { edited, goodPair, setCell } from '@/lib/area/test-fixture';
import { setCurrent, uploadMarket } from '@/lib/area/upload';

import { describeDb, freshDatabase, type FreshDatabase } from './fresh-db';

// AREA-4 on real Postgres, as the app's role: the upload and its rollback, the grants that keep
// records as records, the shape checks, the version numbers under two saves at once, and that the
// market data has no row level security (it is network-wide, not per legal entity).
const ME = randomUUID();
const WHO = { sub: ME, role: 'DIREKTUR' };
const MANAGE: TeamAccess = { read: true, manage: true, stop: true, role: 'DIREKTUR' };
const pair = goodPair();
const files = (csv = pair.csv) => ({ csv: new Blob([csv]), meta: new Blob([JSON.stringify(pair.meta)]), laporan: new Blob([JSON.stringify(pair.report)]) });

describeDb('AREA-4: market data and assumptions on real Postgres', () => {
  let db: FreshDatabase;
  beforeAll(async () => {
    db = await freshDatabase();
  }, 180_000);
  afterAll(async () => db?.drop());
  beforeEach(async () => {
    // The app's role may not delete from the append-only tables, so a test starts clean through the superuser.
    await db.superuser.$transaction(async (tx) => {
      await tx.$executeRawUnsafe('SET LOCAL session_replication_role = replica');
      for (const table of ['market_current', 'market_rows', 'market_datasets', 'assumption_values', 'assumption_versions']) await tx.$executeRawUnsafe(`DELETE FROM ${table}`);
    });
  });

  it('writes the dataset, its rows and the pointer when the app uploads', async () => {
    expect(await uploadMarket(db.app, WHO, MANAGE, files())).toEqual({ ok: true, done: 'UPLOADED', detail: { periode: '2026-11' } });
    const cur = await getCurrentDataset(db.app);
    expect(cur).toMatchObject({ period: '2026-11', release: '2026-11-18.0', rowCount: 67, uploadedByRole: 'DIREKTUR' });
    expect(cur?.attributions).toHaveLength(4);
    expect(cur?.runReport).not.toHaveProperty('candidateFiles');
    expect(await db.app.marketRow.count()).toBe(67);
    const kec = await getMarketRows(db.app, { level: 'kecamatan', category: 'all' });
    expect(kec.map((r) => r.businesses)).toEqual([...kec.map((r) => r.businesses)].sort((a, b) => b - a));
    expect(kec[0]).toMatchObject({ level: 'kecamatan', name: 'Kecamatan Contoh Satu', pctWithPhone: 0.6923 });
    expect((await getCompetitors(db.app, { kecamatanCodes: ['3171010'] })).get('3171010')).toBe(1);
  });

  it('makes a second upload of the same month current and leaves the first one untouched', async () => {
    await uploadMarket(db.app, WHO, MANAGE, files());
    const first = await getCurrentDataset(db.app);
    expect(await uploadMarket(db.app, WHO, MANAGE, files(setCell(pair.csv, 0, 'dataAgeDaysMax', '150')))).toMatchObject({ ok: true });
    const second = await getCurrentDataset(db.app);
    expect(second?.id).not.toBe(first?.id);
    expect(await db.app.marketDataset.count()).toBe(2);
    expect(await db.app.marketRow.count({ where: { datasetId: first?.id } })).toBe(67);
    expect(await db.app.marketRow.count({ where: { datasetId: second?.id } })).toBe(67);
    // The correction for a wrong upload: choose the earlier one again.
    expect(await setCurrent(db.app, WHO, MANAGE, first?.id ?? '')).toMatchObject({ ok: true, done: 'CURRENT_SET' });
    expect((await getCurrentDataset(db.app))?.id).toBe(first?.id);
    expect(await setCurrent(db.app, WHO, MANAGE, randomUUID())).toMatchObject({ error: 'NO_DATASET' });
  });

  it('refuses the same CSV twice and stores no extra rows', async () => {
    await uploadMarket(db.app, WHO, MANAGE, files());
    expect(await uploadMarket(db.app, WHO, MANAGE, files())).toMatchObject({ ok: false, error: 'DUPLICATE' });
    expect(await db.app.marketDataset.count()).toBe(1);
    expect(await db.app.marketRow.count()).toBe(67);
  });

  it('stores every column of every row as the file has it: a spaced depot code, a numbered BPS name, an unknown age', async () => {
    // The rows go in through one INSERT over column arrays; a column put in the wrong array would land here.
    const csv = edited(pair.csv, (rows, headers) => {
      const first = rows[0] as string[];
      first[headers.indexOf('servedByDepot')] = 'BKS-Puri Gading';
      first[headers.indexOf('name')] = 'Cibatok 2';
      first[headers.indexOf('dataAgeDaysMedian')] = '';
      first[headers.indexOf('dataAgeDaysMax')] = '';
    });
    expect(await uploadMarket(db.app, WHO, MANAGE, files(csv))).toMatchObject({ ok: true, done: 'UPLOADED' });
    const parsed = parseMarketFiles({ csv, meta: JSON.stringify(pair.meta), laporan: JSON.stringify(pair.report) });
    if (!parsed.ok) throw new Error('the edited fixture no longer parses');
    const byKey = (a: { level: string; code: string; category: string }, b: typeof a) =>
      `${a.level} ${a.code} ${a.category}`.localeCompare(`${b.level} ${b.code} ${b.category}`);
    const datasetId = (await getCurrentDataset(db.app))?.id;
    const sent = parsed.data.rows.map((r) => ({ ...r, datasetId, pctWithPhone: Number(r.pctWithPhone).toFixed(4) })).sort(byKey);
    const stored = (await db.app.marketRow.findMany()).map((r) => ({ ...r, pctWithPhone: r.pctWithPhone.toFixed(4) })).sort(byKey);
    expect(stored).toEqual(sent);
    expect(stored).toHaveLength(67);
    expect(stored).toContainEqual(expect.objectContaining({ name: 'Cibatok 2', servedByDepot: 'BKS-Puri Gading', dataAgeDaysMedian: null, dataAgeDaysMax: null }));
  });

  it('rolls the whole upload back when a later write fails, and leaves the pointer where it was', async () => {
    await uploadMarket(db.app, WHO, MANAGE, files());
    const before = await getCurrentDataset(db.app);
    // The real uploadMarket, on a valid second file, with the last write of its transaction (the pointer) made to fail:
    // the dataset and its 67 rows were already written inside it, so they must be rolled back.
    const failing = new Proxy(db.app, {
      get: (target, key) =>
        key === '$transaction'
          ? (fn: (tx: unknown) => Promise<unknown>, opts?: object) =>
              target.$transaction(
                (tx) => fn(new Proxy(tx, { get: (t, k) => (k === 'marketCurrent' ? { upsert: async () => Promise.reject(new Error('forced failure at the pointer')) } : Reflect.get(t, k)) })),
                opts,
              )
          : Reflect.get(target, key),
    });
    await expect(uploadMarket(failing as PrismaClient, WHO, MANAGE, files(setCell(pair.csv, 0, 'dataAgeDaysMax', '151')))).rejects.toThrow('forced failure');
    expect(await db.app.marketDataset.count()).toBe(1);
    expect(await db.app.marketRow.count()).toBe(67);
    expect((await getCurrentDataset(db.app))?.id).toBe(before?.id);
  });

  it('keeps records as records: the app may not update or delete them, but may move the pointer', async () => {
    await uploadMarket(db.app, WHO, MANAGE, files());
    await saveAssumptions(db.app, WHO, MANAGE, { effectiveFrom: '2026-12', note: 'Uji', fromSurvey: false, posted: { 'v:hppIdr|all': '2600' } });
    for (const sql of [
      "UPDATE market_rows SET name = 'x'",
      'DELETE FROM market_rows',
      "UPDATE market_datasets SET release = 'x'",
      'DELETE FROM market_datasets',
      'UPDATE assumption_values SET num = 1',
      'DELETE FROM assumption_values',
      "UPDATE assumption_versions SET note = 'x'",
      'DELETE FROM assumption_versions',
      'DELETE FROM market_current',
      'TRUNCATE market_current',
      'TRUNCATE market_rows',
    ]) {
      await expect(db.app.$executeRawUnsafe(sql), sql).rejects.toThrow(/permission denied/);
    }
    await expect(db.app.$executeRawUnsafe('UPDATE market_current SET changed_by = changed_by')).resolves.toBe(1);
    // The owner keeps everything, so a wrong upload can be purged by hand.
    await expect(db.owner.$executeRawUnsafe('DELETE FROM market_current')).resolves.toBe(1);
  });

  it('refuses a scope or a value of the wrong shape, whoever writes it', async () => {
    const v = await db.app.assumptionVersion.create({ data: { number: 1, effectiveFrom: '2026-12', note: 'Uji', createdBy: ME, createdByRole: 'DIREKTUR' } });
    const base = { versionId: v.id, key: 'households', source: 'TYPED' as const };
    await expect(db.app.assumptionValue.create({ data: { ...base, scope: 'kec:12', num: 1 } })).rejects.toThrow();
    await expect(db.app.assumptionValue.create({ data: { ...base, scope: 'kec:3171010', num: 1, text: 'x' } })).rejects.toThrow();
    await expect(db.app.assumptionValue.create({ data: { ...base, scope: 'kec:3171010' } })).rejects.toThrow();
    await expect(db.app.assumptionValue.create({ data: { ...base, scope: 'kec:3171010', num: 1 } })).resolves.toBeTruthy();
    // HD depot codes hold spaces ("BKS-Puri Gading"); a space at either end, or a 31st character, is still refused.
    const depot = { ...base, key: 'fixedCostIdr', num: 1 };
    await expect(db.app.assumptionValue.create({ data: { ...depot, scope: 'depot:BKS-Puri Gading' } })).resolves.toBeTruthy();
    await expect(db.app.assumptionValue.create({ data: { ...depot, scope: 'depot: BKS' } })).rejects.toThrow();
    await expect(db.app.assumptionValue.create({ data: { ...depot, scope: `depot:${'A'.repeat(31)}` } })).rejects.toThrow();
    await expect(db.app.assumptionVersion.create({ data: { number: 2, effectiveFrom: '2026-13', note: 'Uji', createdBy: ME, createdByRole: 'DIREKTUR' } })).rejects.toThrow();
    await expect(db.app.assumptionVersion.create({ data: { number: 3, effectiveFrom: '2026-12', note: '', createdBy: ME, createdByRole: 'DIREKTUR' } })).rejects.toThrow();
  });

  it('numbers versions 1 to N under two saves at once', async () => {
    const save = (value: string) => saveAssumptions(db.app, WHO, MANAGE, { effectiveFrom: '2026-12', note: 'Serempak', fromSurvey: false, posted: { 'v:hppIdr|all': value } });
    const results = await Promise.all([save('2600'), save('2700'), save('2800')]);
    expect(results.every((r) => r.ok)).toBe(true);
    const numbers = (await db.app.assumptionVersion.findMany({ orderBy: { number: 'asc' } })).map((x) => x.number);
    expect(numbers).toEqual([1, 2, 3]);
    const history = await versionHistory(db.app);
    expect(history.map((h) => h.number)).toEqual([3, 2, 1]);
    expect(history[2]?.changed).toBeGreaterThan(60);
    expect(history[0]?.changed).toBe(1);
  });

  it('picks the version by effective month and answers the code defaults on an empty database', async () => {
    const empty = await getAssumptions(db.app, '2026-12');
    expect(empty).toMatchObject({ version: null, isPlaceholder: true });
    expect(empty.num('hppIdr')).toBe(2500);
    await saveAssumptions(db.app, WHO, MANAGE, { effectiveFrom: '2026-12', note: 'Desember', fromSurvey: true, posted: { 'v:hppIdr|all': '2600' } });
    await saveAssumptions(db.app, WHO, MANAGE, { effectiveFrom: '2027-03', note: 'Maret', fromSurvey: false, posted: { 'v:hppIdr|all': '2700' } });
    expect((await getAssumptions(db.app, '2026-11')).version).toBeNull();
    expect((await getAssumptions(db.app, '2026-12')).num('hppIdr')).toBe(2600);
    expect((await getAssumptions(db.app, '2027-02')).num('hppIdr')).toBe(2600);
    const march = await getAssumptions(db.app, '2027-03');
    expect(march.num('hppIdr')).toBe(2700);
    expect(march.version).toBe(2);
    expect(march.get('hppIdr')?.source).toBe('TYPED');
    expect((await getAssumptions(db.app, '2027-03')).get('conversion', 'cat:kos')?.source).toBe('ASSUMED');
    expect((await getAssumptions(db.app, '2026-12')).get('hppIdr')?.source).toBe('SURVEY');
  });

  it('has no row level security: a read needs no legal entity, unlike a prospect query', async () => {
    await uploadMarket(db.app, WHO, MANAGE, files());
    expect(await db.app.marketRow.count()).toBe(67);
    const policies = await db.superuser.$queryRaw<{ n: bigint }[]>`SELECT count(*) AS n FROM pg_policies WHERE tablename IN ('market_datasets','market_rows','market_current','assumption_versions','assumption_values')`;
    expect(Number(policies[0]?.n)).toBe(0);
    // Contrast: the CRM's prospects are isolated per legal entity and show nothing outside withLegalEntities.
    expect(await db.app.prospect.count()).toBe(0);
  });
});
