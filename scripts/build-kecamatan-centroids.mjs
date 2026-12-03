// AI-AK8b: builds src/lib/area/kecamatan-centroids.json ONCE (code -> [lat, lng]) from OpenStreetMap admin_level 6
// boundaries (ODbL, (c) OpenStreetMap contributors), for provinces 31, 32 and 36, matched by name to the BPS 7-digit
// codes of the hydromart regions asset (services/customer-service/src/infrastructure/geo/regions.json).
//   node scripts/build-kecamatan-centroids.mjs --regions <path to regions.json> [--out <file>]
// One polite Overpass query per province, a User-Agent with no personal data. A busy server is retried twice, 30 s apart;
// then the run stops, keeping what it has. Unmatched kecamatan are listed, not guessed.
import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';

import { matchKecamatan } from './area/kecamatan-match.mjs';

const ENDPOINT = 'https://overpass-api.de/api/interpreter';
const USER_AGENT = 'hydromart-ai-centroids/1.0';
const PROVINCES = [['31', 'ID-JK'], ['32', 'ID-JB'], ['36', 'ID-BT']];
const query = (iso) => `[out:json][timeout:180];area["ISO3166-2"="${iso}"]->.p;rel["boundary"="administrative"]["admin_level"="6"](area.p);out tags center;`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function ask(iso) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      const res = await fetch(ENDPOINT, {
        method: 'POST',
        headers: { 'User-Agent': USER_AGENT, 'Content-Type': 'application/x-www-form-urlencoded' },
        body: `data=${encodeURIComponent(query(iso))}`,
        signal: AbortSignal.timeout(200_000),
      });
      if (res.ok) return (await res.json()).elements ?? [];
      if (![429, 406].includes(res.status) && res.status < 500) throw new Error(`Overpass answered ${res.status}`);
      console.error(`${iso}: Overpass answered ${res.status}`);
    } catch (e) {
      if (String(e.message).startsWith('Overpass answered')) throw e;
      console.error(`${iso}: ${e.name === 'TimeoutError' ? 'timed out' : e.message}`);
    }
    if (attempt >= 2) throw new Error(`${iso}: Overpass did not answer after 2 retries`);
    await sleep(30_000);
  }
}

const { values } = parseArgs({ options: { regions: { type: 'string' }, out: { type: 'string', default: 'src/lib/area/kecamatan-centroids.json' } } });
if (!values.regions) throw new Error('--regions <path to regions.json> is required');
const all = JSON.parse(readFileSync(values.regions, 'utf8')).adm3;
const out = {};
let stopped = null;
for (const [prov, iso] of PROVINCES) {
  const regions = all.filter((r) => r.c.startsWith(prov));
  try {
    const osm = (await ask(iso))
      .map((e) => ({ name: e.tags?.name, lat: e.center?.lat, lng: e.center?.lon }))
      .filter((o) => o.name && Number.isFinite(o.lat) && Number.isFinite(o.lng));
    const { centroids, unmatched } = matchKecamatan(osm, regions);
    Object.assign(out, centroids);
    console.log(`${prov}: ${Object.keys(centroids).length} of ${regions.length} matched (${osm.length} OSM boundaries)`);
    if (unmatched.length) console.log(`${prov} unmatched: ${unmatched.map((u) => `${u.code} ${u.name}`).join('; ')}`);
  } catch (e) {
    stopped = e.message;
    console.error(`stopped: ${stopped}`);
    break;
  }
}
writeFileSync(values.out, `${JSON.stringify(Object.fromEntries(Object.entries(out).sort(([a], [b]) => a.localeCompare(b))), null, 0).replace(/\],"/g, '],\n"')}\n`);
console.log(`wrote ${Object.keys(out).length} centroids to ${values.out}${stopped ? ` (INCOMPLETE: ${stopped})` : ''}`);
