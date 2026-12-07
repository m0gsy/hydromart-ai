// Owner depot (spec 3.7). Reads only the columns it needs from the HQ "Ekspor depot" file
// (the /hq/depots/import columns, apps/web/src/lib/depot-import-columns.ts). The export also
// carries bank accounts: those columns are never read, kept or written anywhere.
import { depotServes, haversineKm, servingDepot } from './geo.mjs';
import { parseCsv } from './csv.mjs';
import { FIXED_STEMS } from './candidates.mjs';

export const DEPOT_NEEDED_COLUMNS = ['code', 'lat', 'lng', 'serviceRadiusKm'];

/** The needed columns a depots file header lacks. @param {string[]} headers */
export function missingDepotColumns(headers) {
  return DEPOT_NEEDED_COLUMNS.filter((c) => !headers.includes(c));
}

/**
 * `lat,lng|lat,lng#lat,lng|...` (rings split by `#`). Anything that is not a list of rings of
 * 3+ finite points reads as "no drawn area" (radius routing), like readServiceArea in platform.
 */
export function parseArea(raw) {
  if (!raw) return null;
  const rings = [];
  for (const ringRaw of raw.split('#').map((r) => r.trim()).filter(Boolean)) {
    const ring = [];
    for (const pair of ringRaw.split('|').map((p) => p.trim()).filter(Boolean)) {
      const [lat, lng, extra] = pair.split(',').map((x) => Number(x.trim()));
      if (extra !== undefined || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
      ring.push({ lat, lng });
    }
    if (ring.length < 3) return null;
    rings.push(ring);
  }
  return rings.length ? rings : null;
}

/** @param {string} text CSV text of the depot export. */
export function parseDepots(text) {
  const { headers, rows } = parseCsv(text);
  const missing = missingDepotColumns(headers);
  if (missing.length) throw new Error(`depots file lacks columns: ${missing.join(', ')}`);
  return rows
    // The Play reviewer depot (HD deploy mode seed-demo, DEMO-01 in Malang) is active in the export but serves no
    // real customer; kept, it stretched the bbox across Java on the first real run (1.2 million Overture rows).
    .filter((r) => r.code && !/^demo-/i.test(r.code))
    .map((r) => {
      if (FIXED_STEMS.includes(r.code.toLowerCase())) {
        throw new Error(`depot code "${r.code}" collides with a fixed candidate file name`);
      }
      return r;
    })
    .map((r) => ({
      id: r.code,
      code: r.code,
      name: r.name ?? '',
      ownershipType: r.ownershipType ?? '',
      lat: r.lat === '' ? Number.NaN : Number(r.lat),
      lng: r.lng === '' ? Number.NaN : Number(r.lng),
      serviceRadiusKm: r.serviceRadiusKm === '' ? null : Number(r.serviceRadiusKm),
      serviceArea: parseArea(r.areaLayanan ?? ''),
    }));
}

/** Union bbox of every placeable depot (and its drawn area) expanded by `marginKm`; null when none. */
export function bboxFromDepots(depots, marginKm) {
  let w = Infinity;
  let s = Infinity;
  let e = -Infinity;
  let n = -Infinity;
  const add = (lat, lng) => {
    w = Math.min(w, lng);
    e = Math.max(e, lng);
    s = Math.min(s, lat);
    n = Math.max(n, lat);
  };
  for (const d of depots) {
    if (!Number.isFinite(d.lat) || !Number.isFinite(d.lng)) continue;
    add(d.lat, d.lng);
    for (const ring of d.serviceArea ?? []) for (const p of ring) add(p.lat, p.lng);
    if (Number.isFinite(d.serviceRadiusKm)) {
      add(d.lat + d.serviceRadiusKm / 111, d.lng + d.serviceRadiusKm / 111);
      add(d.lat - d.serviceRadiusKm / 111, d.lng - d.serviceRadiusKm / 111);
    }
  }
  if (!Number.isFinite(w)) return null;
  const dLat = marginKm / 111;
  const dLng = marginKm / (111 * Math.cos(((s + n) / 2) * (Math.PI / 180)));
  return { west: w - dLng, south: s - dLat, east: e + dLng, north: n + dLat };
}

/**
 * The depot that serves a point and the distance to it; for a point nobody serves (the
 * opportunity case) `ownerDepotCode` is blank and the distance is to the nearest placeable depot.
 */
export function assignDepot(lat, lng, depots) {
  const owner = servingDepot({ lat, lng }, depots);
  if (owner) {
    return { ownerDepotCode: owner.code, nearestDepotCode: owner.code, distanceKm: haversineKm(lat, lng, owner.lat, owner.lng) };
  }
  let best = null;
  for (const d of depots) {
    const km = haversineKm(lat, lng, d.lat, d.lng);
    if (Number.isFinite(km) && (!best || km < best.km || (km === best.km && d.code < best.code))) {
      best = { km, code: d.code };
    }
  }
  return { ownerDepotCode: '', nearestDepotCode: best?.code ?? '', distanceKm: best ? best.km : null };
}

export { depotServes };
