// Port of hydromart-digital RegionLookup.find
// (services/customer-service/src/infrastructure/geo/region-lookup.ts @ 940818f0e).
// Edges are accurate to a few tens of metres, so overlaps and gaps are resolved, not "fixed".
import { pointInServiceArea } from './geo.mjs';

const toRing = (flat) => {
  const ring = [];
  for (let i = 0; i < flat.length; i += 2) ring.push({ lng: flat[i], lat: flat[i + 1] });
  return ring;
};

/** Rings are converted once, not per point (hundreds of thousands of points per run). */
const prepare = (f) => ({
  f,
  polys: f.g.map(([outer, ...holes]) => ({ outer: [toRing(outer)], holes: holes.map((h) => [toRing(h)]) })),
});

function inFeature(point, { f, polys }) {
  const [w, s, e, n] = f.b;
  if (point.lng < w || point.lng > e || point.lat < s || point.lat > n) return false;
  return polys.some(
    (p) => pointInServiceArea(point, p.outer) && !p.holes.some((h) => pointInServiceArea(point, h)),
  );
}

/**
 * @param {{adm3: object[], adm4: object[]}} asset the HD-20a regions.json
 * @returns {(lat:number, lng:number) => null | {kecamatanCode:string, kecamatanName:string, kelurahanCode:string, kelurahanName:string}}
 */
export function createRegionLookup(asset) {
  const adm3 = asset.adm3.map(prepare);
  const adm4 = asset.adm4.map(prepare);
  const byCode = new Map(asset.adm3.map((f) => [f.c, f]));
  const byParent = new Map();
  for (const k of adm4) {
    const list = byParent.get(k.f.p) ?? [];
    list.push(k);
    byParent.set(k.f.p, list);
  }
  const hit = (kec, kel) => ({
    kecamatanCode: kec.c,
    kecamatanName: kec.n,
    kelurahanCode: kel?.c ?? '',
    kelurahanName: kel?.n ?? '',
  });
  return (lat, lng) => {
    const point = { lat, lng };
    const candidates = adm3.filter((k) => inFeature(point, k));
    for (const kec of candidates) {
      const kel = (byParent.get(kec.f.c) ?? []).find((k) => inFeature(point, k));
      if (kel) return hit(kec.f, kel.f);
    }
    if (candidates.length) return hit(candidates[0].f, null);
    const kel = adm4.find((k) => inFeature(point, k));
    const parent = kel && byCode.get(kel.f.p);
    return kel && parent ? hit(parent, kel.f) : null;
  };
}
