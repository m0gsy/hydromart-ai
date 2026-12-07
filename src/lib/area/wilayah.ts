// AREA-5: one assembler for the Wilayah page and the workbook, so both show the same numbers.
// Market rows (AREA-4) joined with the hydromart area answers (R-01, R-02, B-01..B-03) by cell id
// and with the assumptions of the month's version. Server-only; no rendering here.
import { getAssumptions, getCompetitors, getCurrentDataset, getMarketRows, pageMarketRows, type DatasetInfo, type Level, type MarketRowOut, type RowFilter } from './read';
import type { Assumptions } from './assumptions';
import { B2B_IDS } from './categories';
import { DEPOT_CODE } from './depot-code';
import { b2bLine, b2cLine, depotPotential, type B2bRow, type B2cResult, type DepotPotential } from './potential';
import { networkWide, pick, scopedByR02, srcOf, type Hm, type Src } from './wilayah-read';
import { addDays, lastSettledMonth, wibDate } from '@/lib/read/format';
import type { Run } from '@/lib/read/load';

type Db = Parameters<typeof getMarketRows>[0];

const BASE = '/dashboard/api/v1/ai/read';
export const AREAS_PATH = `${BASE}/areas`;
export const PROSPECTS_PATH = `${BASE}/prospects`;

export type LevelKey = 'kecamatan' | 'kelurahan' | 'sel';
export const LEVEL_KEYS: readonly LevelKey[] = ['kecamatan', 'kelurahan', 'sel'];
export const LEVEL_NAME: Record<LevelKey, string> = { kecamatan: 'Kecamatan', kelurahan: 'Kelurahan', sel: 'Sel 1 km' };
const MARKET: Record<LevelKey, Level> = { kecamatan: 'kecamatan', kelurahan: 'kelurahan', sel: 'cell1km' };
const HYDRO: Record<LevelKey, string> = { kecamatan: 'kecamatan', kelurahan: 'kelurahan', sel: 'grid' };

export const PAGE_SIZE = 50;
export const HEADLINE_ROWS = 20_000;
export const MAX_DEPOTS = 100;
const CODE_CHUNK = 500;
const DEPOT = new RegExp(`^${DEPOT_CODE}$`);

export const ASSUMED_CHIP = 'ASUMSI AWAL, ganti dengan hasil survei Tahap 1';

/** The 12 closed months back from the newest answerable one (the 8th rule), newest first, as YYYY-MM. */
export function bulanList(now: number): string[] {
  let day = lastSettledMonth(wibDate(now));
  const out: string[] = [];
  for (let i = 0; i < 12; i += 1) {
    out.push(day.slice(0, 7));
    day = `${addDays(day, -1).slice(0, 8)}01`;
  }
  return out;
}

export type Params = { depot: string | undefined; tingkat: LevelKey; bulan: string; hal: number };

const MAX_PAGE = 100_000;
const halOf = (raw: string | undefined): number => {
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 && n <= MAX_PAGE ? n : 1;
};

/** Anything unknown falls back to the default; the depot is checked against the picker later. */
export function parseParams(q: Record<string, string | string[] | undefined>, now: number): Params {
  const one = (k: string) => (typeof q[k] === 'string' ? (q[k] as string) : undefined);
  const months = bulanList(now);
  const t = one('tingkat');
  const d = one('depot');
  return {
    depot: d === 'luar' ? '' : d && DEPOT.test(d) ? d : undefined,
    tingkat: LEVEL_KEYS.find((k) => k === t) ?? 'kecamatan',
    bulan: months.find((m) => m === one('bulan')) ?? (months[0] as string),
    hal: halOf(one('hal')),
  };
}

export type Sources = { r01: Src; r02: Src; b01: Src; b02: Src; b03: Src };
type Asked = Sources & { r02Outcome: Parameters<typeof networkWide>[0] };

/** The five hydromart answers of one level (R-01, R-02, B-01 now, B-02, B-03): five calls, none retried. */
export async function askLevel(run: Run, level: LevelKey, bulan: string): Promise<Asked> {
  const nowMonth = wibDate(run.now).slice(0, 7);
  const l = HYDRO[level];
  const [r01, r02, b01, b02, b03] = await Promise.all([
    run.answer('pelanggan per wilayah (R-01)', AREAS_PATH, { metric: 'R-01', level: l, month: bulan }),
    run.answer('permintaan belum terlayani (R-02)', AREAS_PATH, { metric: 'R-02', level: l, month: bulan }),
    run.answer('prospek sekarang (B-01)', PROSPECTS_PATH, { metric: 'B-01', level: l, month: nowMonth }),
    run.answer('prospek jadi pelanggan (B-02)', PROSPECTS_PATH, { metric: 'B-02', level: l, month: bulan }),
    run.answer('kunjungan prospek (B-03)', PROSPECTS_PATH, { metric: 'B-03', level: l, month: bulan }),
  ]);
  const v = (o: typeof r01, what: string) => run.view(o, what, 'customers');
  return {
    r01: srcOf(v(r01, 'pelanggan per wilayah'), 'customers', ['customers', 'orders', 'galon']),
    r02: srcOf(v(r02, 'permintaan yang belum terlayani'), 'people', ['people']),
    b01: srcOf(v(b01, 'prospek per wilayah'), 'total', ['total']),
    b02: srcOf(v(b02, 'prospek yang jadi pelanggan'), 'total', ['total']),
    b03: srcOf(v(b03, 'kunjungan ke prospek'), 'visits', ['visits']),
    r02Outcome: r02,
  };
}

export type DepotOption = { code: string; name: string };
export type Shared = {
  now: number;
  dataset: DatasetInfo;
  a: Assumptions;
  bulan: string;
  networkWide: boolean;
  /** The depots the caller may read, with a code. */
  depots: DepotOption[];
  /** The picked depot: a code, '' (outside every area) or undefined (all). */
  depot: string | undefined;
  filter: Pick<RowFilter, 'servedByDepot' | 'servedByDepotIn'>;
  asked: Sources;
};

/** Scope, dataset, assumptions and the hydromart answers of `level`, then the depot rule. Null without a dataset. */
export async function loadShared(run: Run, db: Db, p: Params, level: LevelKey): Promise<Shared | null> {
  const day = wibDate(run.now);
  const [dataset, a, scope, asked] = await Promise.all([
    getCurrentDataset(db),
    getAssumptions(db, p.bulan),
    run.scope(day),
    askLevel(run, level, p.bulan),
  ]);
  if (!dataset) return null;
  const listed = (scope.view.data?.depots ?? []).filter((d): d is { depotId: string; code: string; label: string | null } => typeof d.code === 'string' && DEPOT.test(d.code));
  const depots = listed.map((d) => ({ code: d.code, name: d.label ?? d.code }));
  const network = networkWide(asked.r02Outcome);
  const depot = p.depot === '' ? (network ? '' : undefined) : p.depot !== undefined && depots.some((d) => d.code === p.depot) ? p.depot : undefined;
  // Only a caller positively known to be depot-level is cut to its depots; when scope or R-02 could not be read the
  // market side (network-wide data) still shows, and R-02, luar area and sheet 09 stay hidden (networkWide is false).
  const scoped = scopedByR02(asked.r02Outcome) || (!network && depots.length > 0);
  const filter = depot !== undefined ? { servedByDepot: depot } : scoped ? { servedByDepotIn: depots.map((d) => d.code) } : {};
  return { now: run.now, dataset, a, bulan: p.bulan, networkWide: network, depots, depot, filter, asked };
}

export type Row = {
  code: string;
  name: string;
  /** '' = outside every depot's area */
  depot: string;
  businesses: number;
  withPhone: number;
  pctWithPhone: number;
  ageMedian: number | null;
  /** businesses per category id (13 B2B, agen_galon, depot_air, unmapped) */
  counts: Record<string, number>;
  /** B2B at ramp month 6, before any depot cap: usaha, galon/bln, Rp/bln */
  prospek: number;
  volume: number;
  omzet: number;
  margin: number;
  b01: Hm;
  b02: Hm;
  b03: Hm;
  r01: Hm;
  orders: Hm;
  galon: Hm;
  r02: Hm;
  /** kecamatan level only */
  b2c: B2cResult | null;
  aktual: Hm | null;
};

export const COUNT_IDS = [...B2B_IDS, 'agen_galon', 'depot_air', 'unmapped'] as const;

async function inChunks<T>(codes: string[], read: (chunk: string[]) => Promise<T[]>): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < codes.length; i += CODE_CHUNK) out.push(...(await read(codes.slice(i, i + CODE_CHUNK))));
  return out;
}

/** The joined rows of `all` (the `all`-category market rows of a level, in order). */
export async function buildRows(db: Db, sh: Shared, level: LevelKey, all: MarketRowOut[], src: Sources): Promise<Row[]> {
  const codes = all.map((r) => r.code);
  const per = new Map<string, Map<string, MarketRowOut>>();
  for (const r of await inChunks(codes, (c) => getMarketRows(db, { datasetId: sh.dataset.id, level: MARKET[level], codes: c, limit: c.length * 20 }))) {
    per.set(r.code, (per.get(r.code) ?? new Map()).set(r.category, r));
  }
  const competitors = level === 'kecamatan' ? new Map(await inChunks(codes, async (c) => [...(await getCompetitors(db, { datasetId: sh.dataset.id, kecamatanCodes: c }))])) : null;
  return all.map((r): Row => {
    const cats = per.get(r.code) ?? new Map<string, MarketRowOut>();
    const lines = B2B_IDS.map((id) => b2bLine(sh.a, { category: id, withPhone: cats.get(id)?.withPhone ?? 0 }));
    const r01 = pick(src.r01, r.code, 'customers');
    const aktual = r01.kind === 'value' ? r01.v : null;
    return {
      code: r.code,
      name: r.name,
      depot: r.servedByDepot,
      businesses: r.businesses,
      withPhone: r.withPhone,
      pctWithPhone: r.pctWithPhone,
      ageMedian: r.dataAgeDaysMedian,
      counts: Object.fromEntries(COUNT_IDS.map((id) => [id, cats.get(id)?.businesses ?? 0])),
      prospek: lines.reduce((n, l) => n + l.prospek, 0),
      volume: lines.reduce((n, l) => n + l.volumeTanpaBatas, 0),
      omzet: lines.reduce((n, l) => n + l.omzet, 0),
      margin: lines.reduce((n, l) => n + l.margin, 0),
      b01: pick(src.b01, r.code, 'total'),
      b02: pick(src.b02, r.code, 'total'),
      b03: pick(src.b03, r.code, 'visits'),
      r01,
      orders: pick(src.r01, r.code, 'orders'),
      galon: pick(src.r01, r.code, 'galon'),
      r02: pick(src.r02, r.code, 'people'),
      b2c: competitors ? b2cLine(sh.a, r.code, competitors.get(r.code) ?? 0, aktual) : null,
      aktual: competitors ? r01 : null,
    };
  });
}

/** One page of regions of a level (the page). */
export async function loadPage(db: Db, sh: Shared, level: LevelKey, hal: number): Promise<{ rows: Row[]; total: number; pages: number; hal: number }> {
  const f = { datasetId: sh.dataset.id, level: MARKET[level], category: 'all', ...sh.filter };
  const first = await pageMarketRows(db, f, hal, PAGE_SIZE);
  const pages = Math.max(1, Math.ceil(first.total / PAGE_SIZE));
  const at = Math.min(hal, pages);
  const { rows, total } = at === hal ? first : await pageMarketRows(db, f, at, PAGE_SIZE);
  return { rows: await buildRows(db, sh, level, rows, sh.asked), total, pages, hal: at };
}

/** Up to `limit` regions of a level, largest first (the workbook). */
export async function loadAll(db: Db, sh: Shared, level: LevelKey, src: Sources, limit: number, extra: Partial<RowFilter> = {}): Promise<{ rows: Row[]; truncated: boolean }> {
  const all = await getMarketRows(db, { datasetId: sh.dataset.id, level: MARKET[level], category: 'all', ...sh.filter, ...extra, limit: limit + 1 });
  return { rows: await buildRows(db, sh, level, all.slice(0, limit), src), truncated: all.length > limit };
}

export type DepotLine = { code: string | null; rows: B2bRow[]; p: DepotPotential };
export type Headline = { depots: DepotLine[]; truncated: boolean; moreDepots: boolean };

/** The potential per depot, always on the kecamatan basis (one kecamatan counts for the depot serving its centre). */
export async function loadHeadline(db: Db, sh: Shared): Promise<Headline> {
  // One read per B2B category, each with its own cap: the all-category and non-B2B rows never use up the budget.
  const per = await Promise.all(B2B_IDS.map((category) => getMarketRows(db, { datasetId: sh.dataset.id, level: 'kecamatan', category, ...sh.filter, limit: HEADLINE_ROWS })));
  const rows = per.flat();
  const by = new Map<string, Map<string, number>>();
  for (const r of rows) {
    const m = by.get(r.servedByDepot) ?? new Map<string, number>();
    by.set(r.servedByDepot, m.set(r.category, (m.get(r.category) ?? 0) + r.withPhone));
  }
  const lines = [...by].map(([code, m]): DepotLine => {
    const rs = [...m].map(([category, withPhone]) => ({ category, withPhone }));
    return { code: code === '' ? null : code, rows: rs, p: depotPotential(sh.a, code === '' ? null : code, rs) };
  });
  lines.sort((x, y) => y.p.volumeTanpaBatas - x.p.volumeTanpaBatas || (x.code ?? '').localeCompare(y.code ?? ''));
  return { depots: lines.slice(0, MAX_DEPOTS), truncated: per.some((p) => p.length >= HEADLINE_ROWS), moreDepots: lines.length > MAX_DEPOTS };
}

export const BOOK_ROWS_PER_SHEET = 20_000;
export const BOOK_ROWS_ALL = 30_000;

export type BookData = {
  sh: Shared;
  hl: Headline;
  levels: Record<LevelKey, { rows: Row[]; truncated: boolean }>;
  /** Sel rows outside every depot's area (network callers, depot "all" or "luar"); null otherwise. */
  luar: { rows: Row[]; truncated: boolean; opportunity: { held: boolean; total: number | null } | null } | null;
};

/** Everything the workbook shows: the three levels (15 hydromart calls in parallel), the headline and the unserved cells. */
export async function loadBook(run: Run, db: Db, p: Params): Promise<BookData | null> {
  const [sh, kel, sel] = await Promise.all([loadShared(run, db, p, 'kecamatan'), askLevel(run, 'kelurahan', p.bulan), askLevel(run, 'sel', p.bulan)]);
  if (!sh) return null;
  const hl = await loadHeadline(db, sh);
  const kec = await loadAll(db, sh, 'kecamatan', sh.asked, BOOK_ROWS_PER_SHEET);
  const kl = await loadAll(db, sh, 'kelurahan', kel, Math.min(BOOK_ROWS_PER_SHEET, BOOK_ROWS_ALL - kec.rows.length));
  const sl = await loadAll(db, sh, 'sel', sel, Math.max(0, Math.min(BOOK_ROWS_PER_SHEET, BOOK_ROWS_ALL - kec.rows.length - kl.rows.length)));
  const wantsLuar = sh.networkWide && (sh.depot === undefined || sh.depot === '');
  const lr = wantsLuar ? await loadAll(db, sh, 'sel', sel, BOOK_ROWS_PER_SHEET, { servedByDepot: '' }) : null;
  return {
    sh,
    hl,
    levels: { kecamatan: kec, kelurahan: kl, sel: sl },
    luar: lr ? { ...lr, opportunity: sel.b01.data?.opportunity ?? null } : null,
  };
}
