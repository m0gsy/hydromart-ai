// Candidate files (spec 3.8). The columns are the AREA-1 import contract.
import { toCsv } from './csv.mjs';
import { categoryById } from './categories.mjs';
import { ALLOWED_LICENSES } from './normalize.mjs';

export const CANDIDATE_COLUMNS = [
  'name', 'category', 'address', 'phone', 'lat', 'lng', 'kecamatanCode', 'kelurahanCode', 'gridCell',
  'ownerDepotCode', 'distanceKm', 'source', 'license', 'sourceId', 'sourceDataset', 'sourceUpdated',
  'fetchedDate', 'categoryConfidence', 'alsoIn',
];

/** A file holds at most this many rows, so AREA-1 never refuses one for size. */
export const HARD_MAX_ROWS = 500;
const SOURCES = new Set(['overture', 'osm', 'foursquare_os']);
/** File stems the tool writes itself: a depot code may not take one. */
export const FIXED_STEMS = ['opportunity', 'agen-galon'];
/**
 * The file stem of a depot code. HD codes may hold spaces ("BGR-Bojong Kulur", first real run 8 Dec 2026);
 * anything but letters, digits, - and _ becomes _ in the file name, while every row keeps the exact code.
 */
export const fileStem = (code) => String(code).replace(/[^A-Za-z0-9_-]+/g, '_');

const priorityOf = (r) => categoryById(r.category)?.priority ?? 99;
const byPriority = (a, b) =>
  priorityOf(a) - priorityOf(b) ||
  (a.distanceKm ?? Infinity) - (b.distanceKm ?? Infinity) ||
  (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
const byDistance = (a, b) =>
  (a.distanceKm ?? Infinity) - (b.distanceKm ?? Infinity) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

/**
 * Which rows go to which file. A business goes to the one depot that serves it, or to the
 * opportunity file when none does; resellers go to the agen file, never to a B2B file.
 * @returns {Map<string, object[]>} file stem -> sorted rows
 */
export function groupCandidates(businesses, { minCategoryConfidence = 0.6 } = {}) {
  const groups = new Map();
  const put = (stem, row) => {
    if (!groups.has(stem)) groups.set(stem, []);
    groups.get(stem).push(row);
  };
  // Keyed by the lower-cased stem: Windows and macOS file names ignore case, so "A-1" and "a-1" are one file there.
  // The tool's own stems are taken from the start (null = no depot owns it).
  const codeOfStem = new Map(FIXED_STEMS.map((s) => [s, null]));
  for (const b of businesses) {
    if (!b.name || !b.source || !b.license || b.categoryConfidence < minCategoryConfidence) continue;
    if (b.kind === 'b2b') {
      if (!b.ownerDepotCode) {
        put('opportunity', b);
        continue;
      }
      const stem = fileStem(b.ownerDepotCode);
      const other = codeOfStem.get(stem.toLowerCase());
      if (other === null) throw new Error(`depot code "${b.ownerDepotCode}" would take the tool's own file name ${stem}`);
      if (other !== undefined && other !== b.ownerDepotCode) {
        throw new Error(`depot codes "${other}" and "${b.ownerDepotCode}" would share the file name ${stem}`);
      }
      codeOfStem.set(stem.toLowerCase(), b.ownerDepotCode);
      put(stem, b);
    } else if (b.kind === 'reseller') put('agen-galon', b);
  }
  for (const [stem, rows] of groups) rows.sort(stem === 'agen-galon' ? byDistance : byPriority);
  return groups;
}

/** Split into numbered files of at most `maxRows` rows, up to `parts` files per stem. */
export function planFiles(groups, { maxRows = HARD_MAX_ROWS, parts = 1 } = {}) {
  const size = Math.min(maxRows, HARD_MAX_ROWS);
  const files = [];
  for (const [stem, rows] of [...groups].sort(([a], [b]) => (a < b ? -1 : 1))) {
    for (let p = 0; p < parts && p * size < rows.length; p += 1) {
      files.push({ name: `${stem}-${String(p + 1).padStart(2, '0')}.csv`, rows: rows.slice(p * size, (p + 1) * size) });
    }
  }
  return files;
}

const fixed = (v, digits) => (v === null || v === undefined || !Number.isFinite(v) ? '' : v.toFixed(digits));

/** The CSV text of one file. Throws when any row lacks a primary source or a licensed licence. */
export function candidateCsv(rows, fetchedDate) {
  const out = rows.map((r) => {
    if (!SOURCES.has(r.source)) throw new Error(`candidate row has no valid source: ${r.sourceId}`);
    const ids = String(r.license ?? '').split(';');
    if (!r.license || ids.some((l) => !ALLOWED_LICENSES.includes(l))) {
      throw new Error(`candidate row has no allowed license: ${r.sourceId}`);
    }
    return {
      ...r,
      lat: fixed(r.lat, 6),
      lng: fixed(r.lng, 6),
      distanceKm: fixed(r.distanceKm, 3),
      categoryConfidence: fixed(r.categoryConfidence, 2),
      fetchedDate,
    };
  });
  return toCsv(CANDIDATE_COLUMNS, out, ['phone', 'lat', 'lng', 'gridCell', 'distanceKm']);
}
