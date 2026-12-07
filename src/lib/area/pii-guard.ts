// AREA-4: the guard that keeps a business's name, phone, address or point out of the AI web.
// An allow-list on everything, so free text has nowhere to hide: the CSV header is exactly the
// AREA-T aggregate contract, the only text column (`name`) is a BPS region name, every other
// cell is scanned for what a phone, surel, link or coordinate looks like, the meta file may hold
// only its known keys, and the run report is cut down to a whitelist. A refusal names the file,
// the row and the column, never the value.
import type { Detail, ErrorCode } from './labels';

export type Fail = { error: ErrorCode } & Detail;

/** The AREA-T contract (scripts/area/aggregate.mjs AGGREGATE_COLUMNS): this exact list, in this order. sync.test.ts keeps it equal. */
export const AGGREGATE_COLUMNS = [
  'level', 'code', 'name', 'servedByDepot', 'category', 'businesses', 'withPhone', 'pctWithPhone',
  'dataAgeDaysMedian', 'dataAgeDaysMax', 'bySource', 'release', 'generatedAt',
] as const;

const PII_NAME =
  /(nama|name|phone|telp|tlp|hp|wa|whatsapp|alamat|address|jalan|street|lat|lng|lon|long|koordinat|coord|location|lokasi|email|surel|ktp|nik|npwp|rekening|owner|pemilik|pic|contact|kontak)/i;

const IDENT = /^[A-Za-z][A-Za-z0-9_.:-]{0,39}$/;
const safeName = (name: string) => (IDENT.test(name) ? name : 'tidak dikenal');

/** G1: a header column that is not one of ours and looks like personal data. Null when none does. */
export function guardHeader(headers: readonly string[]): Fail | null {
  const known = new Set<string>(AGGREGATE_COLUMNS);
  const bad = headers.find((h) => !known.has(h) && PII_NAME.test(h));
  return bad === undefined ? null : { error: 'PII_COLUMN', kolom: safeName(bad) };
}

// G4: a phone, a nine-digit run, a surel, a link, a coordinate. The digit run is lifted only for the
// ten-digit kelurahan code, the coordinate shape only for a proportion like 0.4521.
const PHONE = String.raw`(?:\+?62|0)\s?8[\d\s.-]{7,}`;
const REST = String.raw`@|https?:\/\/|www\.|-?\d{1,3}\.\d{4,}`;
const ANY = new RegExp(`${PHONE}|\\d{9,}|${REST}`, 'i');
const NO_RUN = new RegExp(`${PHONE}|${REST}`, 'i');
const PROPORTION = /^(?:0|1|0\.\d{4}|1\.0000)$/;
// Known limit: without a BPS name list, a region `name` is checked only to be letters, spaces and . ' / -
// up to 60 characters, so a letters-only business name on a region row is not caught here. AREA-T writes BPS names.
const REGION_NAME = /^[\p{L} .'/-]{1,60}$/u;
const FREE = new Set(['servedByDepot', 'release']);
const NAME_HINT = /[\d@,]|https?|www/i;
// BPS names a few kelurahan with a small number at the end ("Cibatok 2", "Cimanggu 1", Kab. Bogor), so a space and
// one or two digits there are allowed (owner, 8 Dec 2026). The rest of the name is held to the rules above, so a
// phone, a code or any longer digit run still refuses the file.
const TRAILING_NUMBER = / \d{1,2}$/;

/** A hyphen, dot or space between digits hides a phone from the shape test; the digits alone give it away. */
const digitRun = (s: string) => /\d{9,}/.test(s.replace(/\d{4}-\d{2}-\d{2}/g, '').replace(/[\s.-]/g, ''));
export const looksPersonal = (cell: string): boolean => ANY.test(cell) || digitRun(cell);

/** G2 and G4 over every row of the CSV body (line 1 is the header). */
export function guardRows(headers: readonly string[], rows: readonly (readonly string[])[]): Fail | null {
  const col = (i: number) => (headers[i] !== undefined && AGGREGATE_COLUMNS.includes(headers[i] as never) ? headers[i] : undefined);
  const at = headers.indexOf('level');
  for (let r = 0; r < rows.length; r += 1) {
    const row = rows[r] as readonly string[];
    const isCell = (row[at] ?? '').toLowerCase() === 'cell1km';
    const isKel = (row[at] ?? '').toLowerCase() === 'kelurahan';
    for (let i = 0; i < row.length; i += 1) {
      const cell = row[i] as string;
      const name = col(i);
      const hit = (): Fail => ({ error: 'PII_VALUE', berkas: 'csv', n: r + 2, kolom: name ?? 'tidak dikenal' });
      if (name === 'name') {
        if (cell === '') continue;
        const words = cell.replace(TRAILING_NUMBER, '');
        if (isCell || NAME_HINT.test(words)) return hit();
        if (!REGION_NAME.test(words)) return { error: 'BAD_VALUE', n: r + 2, kolom: 'name', alasan: 'NAME' };
        continue;
      }
      if (cell === '') continue;
      if (name === 'pctWithPhone' && PROPORTION.test(cell)) continue;
      if ((name === 'code' && isKel ? NO_RUN : ANY).test(cell)) return hit();
      if (FREE.has(name ?? '') && digitRun(cell)) return hit();
    }
  }
  return null;
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const exact = (s: string) => new RegExp(`^${escape(s)}$`);
/** The four attribution families (scripts/area/normalize.mjs ATTRIBUTION); sync.test.ts feeds them to these. */
export const ATTRIBUTION_FAMILIES: readonly RegExp[] = [
  new RegExp(
    `^Data from Overture Maps Foundation \\(overturemaps\\.org\\), release [0-9A-Za-z._-]{1,40}, accessed \\d{4}-\\d{2}-\\d{2}\\. ${escape('Places data from Meta, Microsoft and others, available under CDLA Permissive 2.0.')}$`,
  ),
  exact('Data from Foursquare. Copyright 2024 Foursquare Labs, Inc. All rights reserved. Available under Apache 2.0. Foursquare data was transformed to the Overture schema.'),
  exact('Contains information from OpenStreetMap, (c) OpenStreetMap contributors, ODbL 1.0, https://www.openstreetmap.org/copyright'),
  exact('Contains data from Badan Pusat Statistik (BPS), via OCHA ROAP / HDX, CC BY-IGO'),
];
const BPS = ATTRIBUTION_FAMILIES[3] as RegExp;
const isAttribution = (s: string) => s.length <= 600 && ATTRIBUTION_FAMILIES.some((re) => re.test(s));

const META_KEYS = new Set(['generatedAt', 'runDate', 'release', 'bbox', 'attributions', 'rowCounts', 'columns', 'thirdPartyCostIdr', 'paidServicesUsed']);
const COUNT_KEYS = new Set(['businesses', 'kecamatan', 'kelurahan', 'cell1km', 'csvRows']);
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** A bbox as [west, south, east, north], from the array or the {west,south,east,north} object AREA-T writes; null for none; undefined for a malformed one. */
export function readBbox(raw: unknown): [number, number, number, number] | null | undefined {
  if (raw === null || raw === undefined) return null;
  const list = Array.isArray(raw) ? raw : isObject(raw) && Object.keys(raw).length === 4 ? [raw.west, raw.south, raw.east, raw.north] : undefined;
  if (!list || list.length !== 4 || !list.every((x) => typeof x === 'number' && Number.isFinite(x))) return undefined;
  const [w, s, e, n] = list as [number, number, number, number];
  return w >= -180 && e <= 180 && s >= -90 && n <= 90 && w < e && s < n ? [w, s, e, n] : undefined;
}

/** G5: the meta file holds only its known keys, a region (not a point) for a bbox, and attribution lines of the four known families. */
export function guardMeta(meta: unknown): Fail | null {
  if (!isObject(meta)) return { error: 'BAD_META' };
  const extra = Object.keys(meta).find((k) => !META_KEYS.has(k));
  if (extra !== undefined) return { error: 'PII_COLUMN', kolom: safeName(extra) };
  // rowCounts holds the five counts and nothing else: a free key there would be stored as it came.
  if (isObject(meta.rowCounts)) {
    const odd = Object.keys(meta.rowCounts).find((k) => !COUNT_KEYS.has(k));
    if (odd !== undefined) return { error: 'PII_COLUMN', kolom: safeName(odd) };
  }
  const box = readBbox(meta.bbox);
  if (box === undefined) return { error: 'BAD_META' };
  if (box && (box[2] - box[0] < 0.05 || box[3] - box[1] < 0.05)) return { error: 'PII_VALUE', berkas: 'meta', kolom: 'bbox' };
  const lines = meta.attributions;
  if (!Array.isArray(lines) || lines.length < 1 || lines.length > 8 || !lines.every((l) => typeof l === 'string' && isAttribution(l))) return { error: 'BAD_META' };
  if (!lines.some((l) => BPS.test(l as string))) return { error: 'BAD_META' };
  for (const key of ['release', 'generatedAt', 'runDate'] as const) {
    const v = meta[key];
    if (typeof v === 'string' && looksPersonal(v)) return { error: 'PII_VALUE', berkas: 'meta', kolom: key };
  }
  const paid = meta.paidServicesUsed;
  if (paid !== undefined && (!Array.isArray(paid) || paid.length > 20 || paid.some((p) => typeof p !== 'string' || p.length > 80 || looksPersonal(p)))) {
    return { error: 'PII_VALUE', berkas: 'meta', kolom: 'paidServicesUsed' };
  }
  return null;
}

const REPORT_KEYS = ['runDate', 'command', 'rowsIn', 'dropped', 'landlineOrInvalid', 'dedupe', 'businesses', 'byCategory', 'attributions', 'thirdPartyCostIdr', 'paidServicesUsed', 'versions', 'sources'];
const SAFE_TEXT = /^[A-Za-z0-9 ._:+-]{0,120}$/;
const REPORT_KEY = /^[A-Za-z0-9_.:-]{1,40}$/;
const MAX_DEPTH = 4;
const MAX_LEAVES = 200;

/**
 * G6: run-report.json kept only as the whitelist above. Every other key (notably `candidateFiles`,
 * which lists depot file names) is dropped without a word; what stays is walked: nested keys and
 * text must be plain words, a number may not be a long run of digits or a coordinate.
 */
export function cleanRunReport(raw: unknown): { ok: true; report: Record<string, unknown> } | { ok: false; fail: Fail } {
  const refuse = { ok: false, fail: { error: 'PII_VALUE', berkas: 'laporan', kolom: 'run-report' } } as const;
  if (!isObject(raw)) return { ok: false, fail: { error: 'BAD_META' } };
  let leaves = 0;
  const walk = (v: unknown, depth: number, key: string): boolean => {
    if (depth > MAX_DEPTH) return false;
    if (Array.isArray(v)) return v.every((x) => walk(x, depth + 1, key));
    if (isObject(v)) return Object.entries(v).every(([k, x]) => REPORT_KEY.test(k) && !ANY.test(k) && walk(x, depth + 1, k));
    leaves += 1;
    if (leaves > MAX_LEAVES) return false;
    if (typeof v === 'string') return isAttribution(v) || (SAFE_TEXT.test(v) && !looksPersonal(v));
    if (typeof v === 'number') return Number.isFinite(v) && !(Number.isInteger(v) && Math.abs(v) >= 1e8 && key !== 'bytes') && !/\.\d{5,}/.test(String(v));
    return typeof v === 'boolean' || v === null;
  };
  const report: Record<string, unknown> = {};
  for (const k of REPORT_KEYS) {
    if (!Object.hasOwn(raw, k)) continue;
    if (!walk(raw[k], 1, k)) return refuse;
    report[k] = raw[k];
  }
  return { ok: true, report };
}
