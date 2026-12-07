// AREA-4: reads and checks the AREA-T aggregate pair (market-aggregates.csv, its meta.json and the
// optional run-report.json). Pure: no database, so every refusal is tested with a string. The PII
// guard runs before any other check; the first failure wins and nothing is written until all pass.
import { ROW_CATEGORIES } from './categories';
import { parseCsv } from './csv';
import { DEPOT_CODE } from './depot-code';
import type { Mismatch, Reason } from './labels';
import { AGGREGATE_COLUMNS, cleanRunReport, guardHeader, guardMeta, guardRows, readBbox, type Fail } from './pii-guard';

export const MAX_ROWS = 300_000;
export type MarketLevelName = 'KECAMATAN' | 'KELURAHAN' | 'CELL1KM';
export type MarketRowIn = {
  level: MarketLevelName;
  code: string;
  category: string;
  name: string;
  servedByDepot: string;
  businesses: number;
  withPhone: number;
  /** As the CSV writes it ("0.4521"): the column is a DECIMAL(5,4). */
  pctWithPhone: string;
  dataAgeDaysMedian: number | null;
  dataAgeDaysMax: number | null;
  bySource: Record<string, number>;
};
export type ParsedMarket = {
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
  rows: MarketRowIn[];
};
export type Parsed = { ok: true; data: ParsedMarket } | { ok: false; fail: Fail };

const LEVELS: Record<string, MarketLevelName> = { kecamatan: 'KECAMATAN', kelurahan: 'KELURAHAN', cell1km: 'CELL1KM' };
const LEVEL_LOWER: Record<MarketLevelName, 'kecamatan' | 'kelurahan' | 'cell1km'> = { KECAMATAN: 'kecamatan', KELURAHAN: 'kelurahan', CELL1KM: 'cell1km' };
const CODE: Record<MarketLevelName, RegExp> = { KECAMATAN: /^\d{7}$/, KELURAHAN: /^\d{10}$/, CELL1KM: /^-?\d{1,5}:-?\d{1,5}$/ };
const SOURCES = new Set(['overture', 'osm', 'foursquare_os']);
const INT = /^\d{1,9}$/;
const PCT = /^(?:0|1|0\.\d{4}|1\.0000)$/;
const DEPOT = new RegExp(`^(?:${DEPOT_CODE})?$`);
const RELEASE = /^[0-9A-Za-z._-]{0,40}$/;
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const int = (v: unknown, max = 2_000_000_000): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= max;

const bad = (n: number, kolom: string, alasan: Reason): Parsed => ({ ok: false, fail: { error: 'BAD_VALUE', n, kolom, alasan } });
const mismatch = (hal: Mismatch): Parsed => ({ ok: false, fail: { error: 'META_MISMATCH', hal } });
const refuse = (fail: Fail): Parsed => ({ ok: false, fail });

type Meta = {
  runDate: string;
  release: string;
  generatedAt: string;
  rowCounts: ParsedMarket['counts'];
  columns: unknown;
  thirdPartyCostIdr: number;
};

/** The meta fields the checks lean on, each of its own type. Null when one is missing or of the wrong kind. */
function readMeta(m: Record<string, unknown>): Meta | null {
  const rc = m.rowCounts;
  if (typeof m.runDate !== 'string' || !DAY.test(m.runDate) || new Date(`${m.runDate}T00:00:00Z`).toISOString().slice(0, 10) !== m.runDate) return null;
  if (typeof m.release !== 'string' || !RELEASE.test(m.release)) return null;
  if (typeof m.generatedAt !== 'string' || !INSTANT.test(m.generatedAt) || Number.isNaN(Date.parse(m.generatedAt))) return null;
  if (!isObject(rc) || !(['businesses', 'kecamatan', 'kelurahan', 'cell1km', 'csvRows'] as const).every((k) => int(rc[k]))) return null;
  const cost = m.thirdPartyCostIdr ?? 0;
  if (!int(cost)) return null;
  return {
    runDate: m.runDate,
    release: m.release,
    generatedAt: m.generatedAt,
    rowCounts: { businesses: rc.businesses, kecamatan: rc.kecamatan, kelurahan: rc.kelurahan, cell1km: rc.cell1km, csvRows: rc.csvRows } as ParsedMarket['counts'],
    columns: m.columns,
    thirdPartyCostIdr: cost,
  };
}

/** One data row, typed. A failure carries the 1-based CSV line (the header is line 1). */
function typedRow(cells: readonly string[], line: number, meta: Meta): MarketRowIn | Parsed {
  if (cells.length !== AGGREGATE_COLUMNS.length) return bad(line, 'level', 'COLUMNS');
  const [lv = '', code = '', name = '', depot = '', category = '', b = '', wp = '', pct = '', med = '', max = '', src = '', release = '', at = ''] = cells;
  const level = LEVELS[lv];
  if (!level) return bad(line, 'level', 'LEVEL');
  if (!CODE[level].test(code)) return bad(line, 'code', 'CODE');
  if (!ROW_CATEGORIES.includes(category)) return bad(line, 'category', 'CATEGORY');
  if (!DEPOT.test(depot)) return bad(line, 'servedByDepot', 'DEPOT');
  if (!INT.test(b)) return bad(line, 'businesses', 'INT');
  if (!INT.test(wp)) return bad(line, 'withPhone', 'INT');
  const businesses = Number(b);
  const withPhone = Number(wp);
  if (withPhone > businesses) return bad(line, 'withPhone', 'INT');
  if (!PCT.test(pct) || Math.abs(Number(pct) - (businesses ? withPhone / businesses : 0)) > 0.00006) return bad(line, 'pctWithPhone', 'PCT');
  const age = (v: string, col: string): number | null | Parsed => {
    if (v === '') return null;
    return /^\d{1,5}$/.test(v) && Number(v) <= 36_500 ? Number(v) : bad(line, col, 'AGE');
  };
  const dataAgeDaysMedian = age(med, 'dataAgeDaysMedian');
  if (typeof dataAgeDaysMedian === 'object' && dataAgeDaysMedian !== null) return dataAgeDaysMedian;
  const dataAgeDaysMax = age(max, 'dataAgeDaysMax');
  if (typeof dataAgeDaysMax === 'object' && dataAgeDaysMax !== null) return dataAgeDaysMax;
  if (dataAgeDaysMedian !== null && dataAgeDaysMax !== null && dataAgeDaysMedian > dataAgeDaysMax) return bad(line, 'dataAgeDaysMedian', 'AGE');
  let bySource: Record<string, number> = {};
  try {
    const parsed: unknown = JSON.parse(src);
    if (!isObject(parsed)) return bad(line, 'bySource', 'SOURCE');
    bySource = parsed as Record<string, number>;
  } catch {
    return bad(line, 'bySource', 'SOURCE');
  }
  const counts = Object.entries(bySource);
  if (!counts.every(([k, v]) => SOURCES.has(k) && int(v)) || counts.reduce((s, [, v]) => s + v, 0) !== businesses) return bad(line, 'bySource', 'SOURCE');
  if (release !== meta.release) return bad(line, 'release', 'RELEASE');
  if (at !== meta.generatedAt) return bad(line, 'generatedAt', 'TIME');
  return { level, code, category, name, servedByDepot: depot, businesses, withPhone, pctWithPhone: pct, dataAgeDaysMedian, dataAgeDaysMax, bySource };
}

const isParsed = (v: MarketRowIn | Parsed): v is Parsed => 'ok' in v;

/** Reads the three files' text (BOM and size handled by the caller's decode). `laporan` may be null. */
export function parseMarketFiles(files: { csv: string; meta: string; laporan: string | null }): Parsed {
  let metaRaw: unknown;
  let reportRaw: unknown = null;
  try {
    metaRaw = JSON.parse(files.meta.charCodeAt(0) === 0xfeff ? files.meta.slice(1) : files.meta);
    if (files.laporan !== null) reportRaw = JSON.parse(files.laporan.charCodeAt(0) === 0xfeff ? files.laporan.slice(1) : files.laporan);
  } catch {
    return refuse({ error: 'BAD_META' });
  }
  const csv = parseCsv(files.csv);
  if (csv.rows.length > MAX_ROWS) return refuse({ error: 'TOO_MANY_ROWS' });

  // The PII guard first, before anything else is looked at.
  const stop = guardHeader(csv.headers) ?? guardMeta(metaRaw) ?? guardRows(csv.headers, csv.rows);
  if (stop) return refuse(stop);
  let runReport: Record<string, unknown> | null = null;
  if (files.laporan !== null) {
    const cleaned = cleanRunReport(reportRaw);
    if (!cleaned.ok) return refuse(cleaned.fail);
    runReport = cleaned.report;
  }

  if (csv.headers.length !== AGGREGATE_COLUMNS.length || csv.headers.some((h, i) => h !== AGGREGATE_COLUMNS[i])) return refuse({ error: 'BAD_HEADER' });
  if (csv.rows.length === 0) return refuse({ error: 'BAD_HEADER' });
  const meta = readMeta(metaRaw as Record<string, unknown>);
  if (!meta) return refuse({ error: 'BAD_META' });

  const rows: MarketRowIn[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < csv.rows.length; i += 1) {
    const row = typedRow(csv.rows[i] as string[], i + 2, meta);
    if (isParsed(row)) return row;
    const key = `${row.level}|${row.code}|${row.category}`;
    if (seen.has(key)) return refuse({ error: 'DUP_KEY', n: i + 2 });
    seen.add(key);
    rows.push(row);
  }

  const kecamatan = new Set(rows.filter((r) => r.level === 'KECAMATAN').map((r) => r.code));
  const line = new Map(rows.map((r, i) => [`${r.level}|${r.code}|${r.category}`, i + 2]));
  for (const r of rows) {
    if (r.level === 'KELURAHAN' && !kecamatan.has(r.code.slice(0, 7))) return refuse({ error: 'KEL_NO_KEC', n: line.get(`${r.level}|${r.code}|${r.category}`) });
  }

  // Per region: the `all` row is the sum of the others, for businesses and for withPhone.
  const regions = new Map<string, { all?: MarketRowIn; businesses: number; withPhone: number }>();
  for (const r of rows) {
    const g = regions.get(`${r.level}|${r.code}`) ?? { businesses: 0, withPhone: 0 };
    if (r.category === 'all') g.all = r;
    else {
      g.businesses += r.businesses;
      g.withPhone += r.withPhone;
    }
    regions.set(`${r.level}|${r.code}`, g);
  }
  for (const [key, g] of regions) {
    if (!g.all || g.all.businesses !== g.businesses || g.all.withPhone !== g.withPhone) {
      const [level = '', code = ''] = key.split('|');
      return refuse({ error: 'SUM_MISMATCH', level: LEVEL_LOWER[level as MarketLevelName], kode: code });
    }
  }

  // The meta file against the CSV.
  const all = (level: MarketLevelName) => rows.filter((r) => r.level === level && r.category === 'all');
  const sum = (list: MarketRowIn[]) => list.reduce((s, r) => s + r.businesses, 0);
  const rc = meta.rowCounts;
  if (!Array.isArray(meta.columns) || meta.columns.length !== AGGREGATE_COLUMNS.length || meta.columns.some((c, i) => c !== AGGREGATE_COLUMNS[i])) return mismatch('COLUMNS');
  if (rc.csvRows !== rows.length) return mismatch('ROWS');
  if (rc.kecamatan !== all('KECAMATAN').length) return mismatch('KECAMATAN');
  if (rc.kelurahan !== all('KELURAHAN').length) return mismatch('KELURAHAN');
  if (rc.cell1km !== all('CELL1KM').length) return mismatch('CELLS');
  if (sum(all('KECAMATAN')) !== rc.businesses || sum(all('CELL1KM')) !== rc.businesses) return mismatch('BUSINESSES');

  const m = metaRaw as Record<string, unknown>;
  return {
    ok: true,
    data: {
      period: meta.runDate.slice(0, 7),
      runDate: meta.runDate,
      release: meta.release,
      generatedAt: new Date(meta.generatedAt),
      rowCount: rows.length,
      counts: rc,
      bbox: readBbox(m.bbox) ?? null,
      attributions: m.attributions as string[],
      thirdPartyCostIdr: meta.thirdPartyCostIdr,
      runReport,
      rows,
    },
  };
}
