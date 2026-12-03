// AI-AK8b: pure part of scripts/build-kecamatan-centroids.mjs: Wikidata rows (P1588 BPS code, P625 coordinate) to centroids.
export const BOX = { latMin: -7.9, latMax: -5.8, lngMin: 105.0, lngMax: 108.9 };

/** "Point(106.9226 -6.2806)" (longitude first) to [lat, lng]; null for anything else. */
export function parsePoint(wkt) {
  const m = /^Point\(\s*(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s*\)$/.exec(String(wkt ?? ''));
  return m ? [Number(m[2]), Number(m[1])] : null;
}

const inBox = ([lat, lng]) => lat >= BOX.latMin && lat <= BOX.latMax && lng >= BOX.lngMin && lng <= BOX.lngMax;

/**
 * @param {{code: string, coord: string}[]} rows  Wikidata rows
 * @param {string[]} known  the kecamatan codes of the regions asset
 * @returns {{centroids: Record<string,[number,number]>, unmatched: string[], outside: string[]}}
 * A code with several coordinates takes the first after sorting the ones inside BOX; a code with none inside is listed.
 */
export function buildCentroids(rows, known) {
  const by = new Map();
  for (const r of rows) {
    const p = parsePoint(r.coord);
    if (p) by.set(r.code, [...(by.get(r.code) ?? []), p]);
  }
  const centroids = {};
  const outside = [];
  for (const code of [...known].sort()) {
    const all = by.get(code) ?? [];
    if (all.length === 0) continue;
    // The box first, then the first of what is left: a valid second point is kept.
    const pts = all.filter(inBox).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    if (pts.length > 0) centroids[code] = pts[0].map((x) => Math.round(x * 1e4) / 1e4);
    else outside.push(code);
  }
  return { centroids, outside, unmatched: [...known].sort().filter((c) => !(c in centroids) && !outside.includes(c)) };
}
