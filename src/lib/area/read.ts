// AREA-4: the read API of the market data and the assumptions, for the pages here and for AREA-5.
// Server-only, and the data is network-wide: no legal entity, no withLegalEntities. Nothing here
// returns the name of a business, because none exists in the data.
import type { PrismaClient } from '@/generated/prisma/client';

import { buildAssumptions, type Assumptions, type Entry, type Source } from './assumptions';

type Db = Pick<PrismaClient, 'marketDataset' | 'marketRow' | 'marketCurrent' | 'assumptionVersion' | 'assumptionValue'>;

export type Level = 'kecamatan' | 'kelurahan' | 'cell1km';
const LEVEL = { kecamatan: 'KECAMATAN', kelurahan: 'KELURAHAN', cell1km: 'CELL1KM' } as const;
export const levelOf = (l: 'KECAMATAN' | 'KELURAHAN' | 'CELL1KM'): Level => l.toLowerCase() as Level;

export type DatasetInfo = {
  id: string;
  period: string;
  runDate: string;
  release: string;
  generatedAt: Date;
  rowCount: number;
  counts: { businesses: number; kecamatan: number; kelurahan: number; cell1km: number; csvRows: number };
  bbox: [number, number, number, number] | null;
  attributions: string[];
  thirdPartyCostIdr: number;
  runReport: Record<string, unknown> | null;
  uploadedByRole: string;
  uploadedAt: Date;
};

export type MarketRowOut = {
  level: Level;
  code: string;
  category: string;
  name: string;
  servedByDepot: string;
  businesses: number;
  withPhone: number;
  pctWithPhone: number;
  dataAgeDaysMedian: number | null;
  dataAgeDaysMax: number | null;
  bySource: Record<string, number>;
};

const info = (d: {
  id: string; period: string; runDate: string; release: string; generatedAt: Date; rowCount: number; counts: unknown; bbox: unknown;
  attributions: string[]; thirdPartyCostIdr: number; runReport: unknown; uploadedByRole: string; uploadedAt: Date;
}): DatasetInfo => ({
  id: d.id,
  period: d.period,
  runDate: d.runDate,
  release: d.release,
  generatedAt: d.generatedAt,
  rowCount: d.rowCount,
  counts: d.counts as DatasetInfo['counts'],
  bbox: d.bbox as DatasetInfo['bbox'],
  attributions: d.attributions,
  thirdPartyCostIdr: d.thirdPartyCostIdr,
  runReport: d.runReport as DatasetInfo['runReport'],
  uploadedByRole: d.uploadedByRole,
  uploadedAt: d.uploadedAt,
});

/** The dataset every market screen shows; null before the first upload. */
export async function getCurrentDataset(db: Db): Promise<DatasetInfo | null> {
  const cur = await db.marketCurrent.findUnique({ where: { id: 1 }, include: { dataset: true } });
  return cur ? info(cur.dataset) : null;
}

/** Every upload, newest first, with the one in force marked. */
export async function listDatasets(db: Db, limit = 100): Promise<(DatasetInfo & { current: boolean })[]> {
  const [all, cur] = await Promise.all([
    db.marketDataset.findMany({ orderBy: [{ uploadedAt: 'desc' }, { id: 'asc' }], take: limit }),
    db.marketCurrent.findUnique({ where: { id: 1 } }),
  ]);
  return all.map((d) => ({ ...info(d), current: d.id === cur?.datasetId }));
}

export type RowFilter = {
  /** Omitted: the current dataset (none: no rows). */
  datasetId?: string;
  level: Level;
  /** Omitted: every category, the `all` totals included. */
  category?: string;
  codes?: string[];
  /** '' = outside every depot's area; omitted: any. */
  servedByDepot?: string;
  /** Only these depots (a depot-level caller's own); wins over servedByDepot. */
  servedByDepotIn?: string[];
};

const rowOut = (r: {
  level: 'KECAMATAN' | 'KELURAHAN' | 'CELL1KM'; code: string; category: string; name: string; servedByDepot: string; businesses: number; withPhone: number;
  pctWithPhone: { toString(): string }; dataAgeDaysMedian: number | null; dataAgeDaysMax: number | null; bySource: unknown;
}): MarketRowOut => ({
  level: levelOf(r.level),
  code: r.code,
  category: r.category,
  name: r.name,
  servedByDepot: r.servedByDepot,
  businesses: r.businesses,
  withPhone: r.withPhone,
  pctWithPhone: Number(r.pctWithPhone.toString()),
  dataAgeDaysMedian: r.dataAgeDaysMedian,
  dataAgeDaysMax: r.dataAgeDaysMax,
  bySource: r.bySource as Record<string, number>,
});

async function whereOf(db: Db, f: RowFilter) {
  const datasetId = f.datasetId ?? (await db.marketCurrent.findUnique({ where: { id: 1 } }))?.datasetId;
  if (!datasetId) return null;
  return {
    datasetId,
    level: LEVEL[f.level],
    ...(f.category ? { category: f.category } : {}),
    ...(f.codes ? { code: { in: f.codes } } : {}),
    ...(f.servedByDepotIn ? { servedByDepot: { in: f.servedByDepotIn } } : f.servedByDepot !== undefined ? { servedByDepot: f.servedByDepot } : {}),
  };
}

const ORDER = [{ businesses: 'desc' }, { code: 'asc' }, { category: 'asc' }] as const;

/** Rows returned when a caller names no `limit`; a dataset can hold 300,000. Pass a larger `limit` on purpose to read more (AREA-5). */
export const DEFAULT_ROW_LIMIT = 5000;

export async function getMarketRows(db: Db, f: RowFilter & { limit?: number }): Promise<MarketRowOut[]> {
  const where = await whereOf(db, f);
  if (!where) return [];
  const rows = await db.marketRow.findMany({ where, orderBy: [...ORDER], take: f.limit ?? DEFAULT_ROW_LIMIT });
  return rows.map(rowOut);
}

/** One page of rows for the screen, with the total behind the filter. */
export async function pageMarketRows(db: Db, f: RowFilter, page: number, size = 50): Promise<{ rows: MarketRowOut[]; total: number }> {
  const where = await whereOf(db, f);
  if (!where) return { rows: [], total: 0 };
  const [rows, total] = await Promise.all([
    db.marketRow.findMany({ where, orderBy: [...ORDER], skip: Math.max(0, page - 1) * size, take: size }),
    db.marketRow.count({ where }),
  ]);
  return { rows: rows.map(rowOut), total };
}

/** Depot-water businesses (competitors) per kecamatan, from the dataset's depot_air rows. */
export async function getCompetitors(db: Db, f: { datasetId?: string; kecamatanCodes: string[] }): Promise<Map<string, number>> {
  const rows = await getMarketRows(db, { datasetId: f.datasetId, level: 'kecamatan', category: 'depot_air', codes: f.kecamatanCodes });
  return new Map(rows.map((r) => [r.code, r.businesses]));
}

/** Coverage of a dataset for the "data age and coverage" panel: from the kecamatan totals. */
export async function datasetCoverage(db: Db, datasetId: string): Promise<{ businesses: number; withPhone: number; oldestDays: number | null }> {
  const a = await db.marketRow.aggregate({
    where: { datasetId, level: 'KECAMATAN', category: 'all' },
    _sum: { businesses: true, withPhone: true },
    _max: { dataAgeDaysMax: true },
  });
  return { businesses: a._sum.businesses ?? 0, withPhone: a._sum.withPhone ?? 0, oldestDays: a._max.dataAgeDaysMax };
}

// ---- assumptions -------------------------------------------------------------------------

export type Stored = { version: number | null; effectiveFrom: string | null; entries: Entry[] };

/** The values of the version in force for a month (YYYY-MM): the greatest effectiveFrom up to it, the greatest number among equals. */
export async function loadStored(db: Db, month: string): Promise<Stored> {
  const v = await db.assumptionVersion.findFirst({ where: { effectiveFrom: { lte: month } }, orderBy: [{ effectiveFrom: 'desc' }, { number: 'desc' }] });
  if (!v) return { version: null, effectiveFrom: null, entries: [] };
  const values = await db.assumptionValue.findMany({ where: { versionId: v.id } });
  return {
    version: v.number,
    effectiveFrom: v.effectiveFrom,
    entries: values.map((x) => ({ key: x.key, scope: x.scope, num: x.num === null ? null : Number(x.num.toString()), text: x.text, source: x.source as Source })),
  };
}

export async function getAssumptions(db: Db, month: string): Promise<Assumptions> {
  const s = await loadStored(db, month);
  return buildAssumptions(s.version, s.effectiveFrom, s.entries);
}

export type VersionRow = { number: number; effectiveFrom: string; createdByRole: string; createdAt: Date; note: string; fromSurvey: boolean; changed: number };

/** The newest versions, each with how many values differ from the version before it. */
export async function versionHistory(db: Pick<PrismaClient, '$queryRaw'>, limit = 20): Promise<VersionRow[]> {
  const rows = await db.$queryRaw<
    { number: number; effective_from: string; created_by_role: string; created_at: Date; note: string; from_survey: boolean; changed: bigint }[]
  >`
    SELECT v.number, v.effective_from, v.created_by_role, v.created_at, v.note, v.from_survey,
      (SELECT count(*) FROM assumption_values c
        LEFT JOIN assumption_versions p ON p.number = v.number - 1
        LEFT JOIN assumption_values pv ON pv.version_id = p.id AND pv.key = c.key AND pv.scope = c.scope
        WHERE c.version_id = v.id
          AND (pv.key IS NULL OR pv.num IS DISTINCT FROM c.num OR pv.text IS DISTINCT FROM c.text)) AS changed
    FROM assumption_versions v
    ORDER BY v.number DESC
    LIMIT ${limit}`;
  return rows.map((r) => ({
    number: r.number,
    effectiveFrom: r.effective_from,
    createdByRole: r.created_by_role,
    createdAt: r.created_at,
    note: r.note,
    fromSurvey: r.from_survey,
    changed: Number(r.changed),
  }));
}
