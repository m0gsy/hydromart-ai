// Market aggregates for AREA-4 (spec 3.9): counts per kecamatan, kelurahan and 1 km cell and
// category. No names, phones, ids or coordinates finer than the cell. Pure: cli.mjs does the I/O.
import { CATEGORIES } from './categories.mjs';
import { toCsv } from './csv.mjs';
import { servingDepot } from './geo.mjs';
import { gridCellCenter } from './grid.mjs';
import { ATTRIBUTION } from './normalize.mjs';

/** The AREA-4 contract: this exact list, in this order. `name` is the BPS region name, never a business. */
export const AGGREGATE_COLUMNS = [
  'level', 'code', 'name', 'servedByDepot', 'category', 'businesses', 'withPhone', 'pctWithPhone',
  'dataAgeDaysMedian', 'dataAgeDaysMax', 'bySource', 'release', 'generatedAt',
];

export const CATEGORY_ORDER = ['all', ...CATEGORIES.map((c) => c.id), 'unmapped'];
const DAY = 86_400_000;

const median = (sorted) => {
  const m = sorted.length >> 1;
  return sorted.length % 2 ? sorted[m] : Math.round((sorted[m - 1] + sorted[m]) / 2);
};

// ponytail: a region's centroid is the centre of its bounding box (can sit outside an odd shape);
// use a polygon centroid if "servedByDepot" is ever wrong for a long thin kecamatan.
const bboxCentre = (f) => (f ? { lat: (f.b[1] + f.b[3]) / 2, lng: (f.b[0] + f.b[2]) / 2 } : null);

function stats(rows, runDate) {
  const withPhone = rows.filter((r) => r.phone).length;
  const ages = rows
    .filter((r) => r.sourceUpdated)
    .map((r) => Math.max(0, Math.round((Date.parse(runDate) - Date.parse(r.sourceUpdated)) / DAY)))
    .sort((a, b) => a - b);
  const bySource = {};
  for (const r of rows) bySource[r.source] = (bySource[r.source] ?? 0) + 1;
  return {
    businesses: rows.length,
    withPhone,
    pctWithPhone: (withPhone / rows.length).toFixed(4),
    dataAgeDaysMedian: ages.length ? median(ages) : '',
    dataAgeDaysMax: ages.length ? ages[ages.length - 1] : '',
    bySource: JSON.stringify(Object.fromEntries(Object.entries(bySource).sort(([a], [b]) => (a < b ? -1 : 1)))),
  };
}

/** The attribution lines for the sources the working set actually uses (spec section 1). */
export function attributionsFor(businesses, release, runDate) {
  const sources = new Set(businesses.map((b) => b.source));
  const licenses = new Set(businesses.flatMap((b) => b.license.split(';')));
  return [
    ...(sources.has('overture') || sources.has('foursquare_os') ? [ATTRIBUTION.overture(release || 'unknown', runDate)] : []),
    ...(licenses.has('Apache-2.0') ? [ATTRIBUTION.foursquare] : []),
    ...(licenses.has('ODbL-1.0') ? [ATTRIBUTION.osm] : []),
    ATTRIBUTION.bps,
  ];
}

/**
 * @param {{businesses:object[], depots:object[], regions:{adm3:object[],adm4:object[]}, runDate:string,
 *   generatedAt:string, release?:string, bbox?:object|null}} input
 * @returns {{rows:object[], csv:string, meta:object}}
 */
export function aggregate({ businesses, depots, regions, runDate, generatedAt, release = '', bbox = null }) {
  const adm3 = new Map(regions.adm3.map((f) => [f.c, f]));
  const adm4 = new Map(regions.adm4.map((f) => [f.c, f]));
  /** @type {Map<string, {level:string, code:string, name:string, centre:object|null, rows:object[]}>} */
  const groups = new Map();
  const add = (level, code, name, centre, b) => {
    const key = `${level}\u0000${code}`;
    if (!groups.has(key)) groups.set(key, { level, code, name, centre, rows: [] });
    groups.get(key).rows.push(b);
  };
  for (const b of businesses) {
    add('kecamatan', b.kecamatanCode, b.kecamatanName, bboxCentre(adm3.get(b.kecamatanCode)), b);
    if (b.kelurahanCode) add('kelurahan', b.kelurahanCode, b.kelurahanName, bboxCentre(adm4.get(b.kelurahanCode)), b);
    add('cell1km', b.gridCell, '', gridCellCenter(b.gridCell), b);
  }

  const levelRank = { kecamatan: 0, kelurahan: 1, cell1km: 2 };
  const rows = [];
  for (const g of [...groups.values()].sort((a, b) => levelRank[a.level] - levelRank[b.level] || (a.code < b.code ? -1 : 1))) {
    const servedByDepot = g.centre ? (servingDepot(g.centre, depots)?.code ?? '') : '';
    for (const category of CATEGORY_ORDER) {
      const sel = category === 'all' ? g.rows : g.rows.filter((r) => r.category === category);
      if (!sel.length) continue;
      rows.push({
        level: g.level, code: g.code, name: g.name, servedByDepot, category, ...stats(sel, runDate), release, generatedAt,
      });
    }
  }

  const csv = toCsv(AGGREGATE_COLUMNS, rows, ['code']);
  const count = (level) => rows.filter((r) => r.level === level && r.category === 'all').length;
  const meta = {
    generatedAt,
    runDate,
    release,
    bbox,
    attributions: attributionsFor(businesses, release, runDate),
    rowCounts: {
      businesses: businesses.length,
      kecamatan: count('kecamatan'),
      kelurahan: count('kelurahan'),
      cell1km: count('cell1km'),
      csvRows: rows.length,
    },
    columns: AGGREGATE_COLUMNS,
    thirdPartyCostIdr: 0,
    paidServicesUsed: [],
  };
  return { rows, csv, meta };
}
