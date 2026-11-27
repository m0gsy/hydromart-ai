// The build stages end to end, as one pure function: normalise, categorise, dedupe, regions,
// depots, candidates. No file I/O here (cli.mjs does it), so the whole thing runs on fixtures.
import { CATEGORIES, categorize, compileRules, unmappedCounts } from './categories.mjs';
import { candidateCsv, groupCandidates, planFiles } from './candidates.mjs';
import { assignDepot, bboxFromDepots } from './depots.mjs';
import { dedupe } from './dedupe.mjs';
import { gridCell1km } from './grid.mjs';
import { normalizeFsq, normalizeOsm, normalizeOverture, ATTRIBUTION } from './normalize.mjs';
import { createRegionLookup } from './regions.mjs';
import { toCsv } from './csv.mjs';

export const DEFAULT_EXCLUDED_DATASETS = ['alltheplaces'];

const REASONS = ['noName', 'noRegion', 'unlicensed', 'closed', 'lowConfidence', 'outOfBbox', 'excludedDataset', 'excludedSource'];

/**
 * @param {{overture?:object[], osm?:object[], fsq?:object[], regions:object, depots:object[], runDate:string,
 *   bbox?:object|null, minConfidence?:number, minCategoryConfidence?:number, maxRows?:number, parts?:number,
 *   excludeSources?:string[], includeDatasets?:string[], marginKm?:number, release?:string}} input
 */
export function runPipeline(input) {
  const {
    overture = [], osm = [], fsq = [], regions, depots, runDate,
    minConfidence = 0.5, minCategoryConfidence = 0.6, maxRows = 500, parts = 1,
    excludeSources = [], includeDatasets = [], marginKm = 15,
  } = input;
  if (includeDatasets.some((d) => d.toLowerCase() === 'alltheplaces')) {
    throw new Error('AllThePlaces is excluded by owner rule and cannot be included');
  }
  const bbox = input.bbox ?? bboxFromDepots(depots, marginKm);
  const excludeDatasets = new Set(DEFAULT_EXCLUDED_DATASETS.filter((d) => !includeDatasets.map((x) => x.toLowerCase()).includes(d)));
  const ctx = { bbox, minConfidence, excludeDatasets };
  const dropped = Object.fromEntries(REASONS.map((r) => [r, 0]));
  let landlineOrInvalid = 0;
  const rowsIn = { overture: overture.length, osm: osm.length, foursquare_os: fsq.length };

  const rules = compileRules();
  const normalised = [];
  const take = (rows, fn, skip) => {
    for (const row of rows) {
      if (skip) {
        dropped.excludedSource += 1;
        continue;
      }
      const res = fn(row, ctx);
      if (res.drop) dropped[res.drop] += 1;
      else {
        if (res.record.phoneRejected) landlineOrInvalid += 1;
        normalised.push({ ...res.record, ...categorize(res.record, rules) });
      }
    }
  };
  take(overture, normalizeOverture, excludeSources.includes('overture'));
  take(fsq, normalizeFsq, excludeSources.includes('foursquare_os') || excludeSources.includes('fsq'));
  take(osm, normalizeOsm, excludeSources.includes('osm'));

  const { records: merged, merged: mergedCount, groupsOverSize5 } = dedupe(normalised);

  const find = createRegionLookup(regions);
  const working = [];
  for (const b of merged) {
    const region = find(b.lat, b.lng);
    if (!region) {
      dropped.noRegion += 1;
      continue;
    }
    working.push({ ...b, ...region, gridCell: gridCell1km(b.lat, b.lng), ...assignDepot(b.lat, b.lng, depots) });
  }

  const groups = groupCandidates(working, { minCategoryConfidence });
  const files = planFiles(groups, { maxRows, parts }).map((f) => ({
    name: f.name,
    rowCount: f.rows.length,
    csv: candidateCsv(f.rows, runDate),
  }));

  const byCategory = {};
  for (const c of CATEGORIES.map((x) => x.id).concat('unmapped')) {
    const rows = working.filter((r) => r.category === c);
    if (rows.length) {
      byCategory[c] = {
        businesses: rows.length,
        pctWithPhone: Number((rows.filter((r) => r.phone).length / rows.length).toFixed(4)),
      };
    }
  }
  const sources = [...new Set(working.flatMap((r) => r.license.split(';')))];
  const report = {
    runDate,
    command: 'build',
    rowsIn,
    dropped,
    landlineOrInvalid,
    dedupe: { merged: mergedCount, groupsOverSize5 },
    businesses: working.length,
    byCategory,
    candidateFiles: Object.fromEntries(files.map((f) => [f.name, f.rowCount])),
    attributions: [
      ...(overture.length || fsq.length ? [ATTRIBUTION.overture(input.release ?? 'unknown', runDate)] : []),
      ...(sources.includes('Apache-2.0') ? [ATTRIBUTION.foursquare] : []),
      ...(sources.includes('ODbL-1.0') ? [ATTRIBUTION.osm] : []),
    ],
    thirdPartyCostIdr: 0,
    paidServicesUsed: [],
  };
  const unmapped = toCsv(['source', 'category', 'count'], unmappedCounts(working));
  return { businesses: working, files, unmappedCsv: unmapped, report };
}
