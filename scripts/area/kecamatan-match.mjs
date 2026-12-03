// AI-AK8b: pure matching of OpenStreetMap kecamatan (admin_level 6) to the BPS 7-digit codes of the hydromart
// regions asset. No I/O: scripts/build-kecamatan-centroids.mjs fetches, this decides.

/** "Kecamatan Cileungsi", "Kec. Cileungsi" and "CILEUNGSI" are one name. */
export function normalizeName(name) {
  return String(name ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/^(kecamatan|kec\.?)\s+/, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

const PAD = 0.1; // degrees (~11 km): a centre this far outside the region's own box is another place with the same name
const inBox = (b, lat, lng) => lng >= b[0] - PAD && lng <= b[2] + PAD && lat >= b[1] - PAD && lat <= b[3] + PAD;
const sqDist = (b, lat, lng) => ((b[0] + b[2]) / 2 - lng) ** 2 + ((b[1] + b[3]) / 2 - lat) ** 2;

/**
 * @param {{name: string, lat: number, lng: number}[]} osm  OSM kecamatan with their centre
 * @param {{c: string, n: string, b: number[]}[]} regions  the kecamatan of ONE province: BPS code, name, [w,s,e,n]
 * @returns {{centroids: Record<string,[number,number]>, unmatched: {code: string, name: string}[]}}
 * Matched by name; a name that several regions share is told apart by whose box holds the centre. A region two
 * OSM items claim goes to the nearer one. Anything unclear is left unmatched, never guessed.
 */
export function matchKecamatan(osm, regions) {
  const byName = new Map();
  for (const r of regions) byName.set(normalizeName(r.n), [...(byName.get(normalizeName(r.n)) ?? []), r]);
  const won = new Map(); // code -> {lat, lng, d}
  for (const o of osm) {
    const same = byName.get(normalizeName(o.name)) ?? [];
    const near = same.filter((r) => inBox(r.b, o.lat, o.lng));
    if (near.length === 0) continue;
    const pick = near.length === 1 ? near[0] : [...near].sort((x, y) => sqDist(x.b, o.lat, o.lng) - sqDist(y.b, o.lat, o.lng))[0];
    const d = sqDist(pick.b, o.lat, o.lng);
    const prev = won.get(pick.c);
    if (!prev || d < prev.d) won.set(pick.c, { lat: o.lat, lng: o.lng, d });
  }
  const centroids = Object.fromEntries([...won].sort(([a], [b]) => a.localeCompare(b)).map(([c, v]) => [c, [Math.round(v.lat * 1e4) / 1e4, Math.round(v.lng * 1e4) / 1e4]]));
  return { centroids, unmatched: regions.filter((r) => !won.has(r.c)).map((r) => ({ code: r.c, name: r.n })) };
}
