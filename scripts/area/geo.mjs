// Ports of hydromart-digital packages/platform/src/domain/geo.ts (haversineKm) and
// service-area.ts (ring test, depotServes, servingDepot), commit 940818f0e.
const EARTH_RADIUS_KM = 6371;
const toRad = (deg) => (deg * Math.PI) / 180;

/** Great-circle distance in km. */
export function haversineKm(aLat, aLng, bLat, bLng) {
  const dLat = toRad(bLat - aLat);
  const dLng = toRad(bLng - aLng);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.sin(dLng / 2) ** 2 * Math.cos(toRad(aLat)) * Math.cos(toRad(bLat));
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.sqrt(h));
}

const cross = (a, b, c) => (b.lng - a.lng) * (c.lat - a.lat) - (b.lat - a.lat) * (c.lng - a.lng);
const within = (a, b, c) =>
  Math.min(a.lng, b.lng) <= c.lng &&
  c.lng <= Math.max(a.lng, b.lng) &&
  Math.min(a.lat, b.lat) <= c.lat &&
  c.lat <= Math.max(a.lat, b.lat);

function inRing(point, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const a = ring[i];
    const b = ring[j];
    // On an edge counts as inside.
    if (cross(a, b, point) === 0 && within(a, b, point)) return true;
    if (
      a.lat > point.lat !== b.lat > point.lat &&
      point.lng < ((b.lng - a.lng) * (point.lat - a.lat)) / (b.lat - a.lat) + a.lng
    ) {
      inside = !inside;
    }
  }
  return inside;
}

/** Inside any ring, boundary included; no rings contain nothing. @param {{lat:number,lng:number}[][]} area */
export function pointInServiceArea(point, area) {
  return area.some((ring) => inRing(point, ring));
}

/** A depot serves a point inside its drawn area, else within its radius; garbage serves nobody. */
export function depotServes(point, depot) {
  const distance = haversineKm(point.lat, point.lng, depot.lat, depot.lng);
  if (!Number.isFinite(distance)) return false;
  if (depot.serviceArea?.length) return pointInServiceArea(point, depot.serviceArea);
  return Number.isFinite(depot.serviceRadiusKm) && distance <= depot.serviceRadiusKm;
}

/** The nearest depot that serves the point (ties by id), or null. */
export function servingDepot(point, depots) {
  let best = null;
  for (const depot of depots) {
    if (!depotServes(point, depot)) continue;
    const distance = haversineKm(point.lat, point.lng, depot.lat, depot.lng);
    if (!best || distance < best.distance || (distance === best.distance && depot.id < best.depot.id)) {
      best = { depot, distance };
    }
  }
  return best?.depot ?? null;
}
