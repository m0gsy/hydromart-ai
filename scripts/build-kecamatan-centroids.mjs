// AI-AK8b: builds src/lib/area/kecamatan-centroids.json ONCE (code -> [lat, lng]) from Wikidata (CC0): P1588 holds the
// BPS 7-digit kecamatan code, P625 the coordinate. Only codes that are kecamatan in the hydromart regions asset are kept
// (services/customer-service/src/infrastructure/geo/regions.json).
//   node scripts/build-kecamatan-centroids.mjs --regions <path to regions.json> [--out <file>]
// One query, two polite retries 30 s apart, a User-Agent with no personal data.
import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';

import { buildCentroids } from './area/kecamatan-wikidata.mjs';

const QUERY = 'SELECT ?code ?coord WHERE { ?item wdt:P1588 ?code; wdt:P625 ?coord. FILTER(STRLEN(?code) = 7 && (STRSTARTS(?code, "31") || STRSTARTS(?code, "32") || STRSTARTS(?code, "36"))) }';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function ask() {
  for (let attempt = 0; ; attempt += 1) {
    try {
      const res = await fetch(`https://query.wikidata.org/sparql?query=${encodeURIComponent(QUERY)}`, {
        headers: { Accept: 'application/sparql-results+json', 'User-Agent': 'hydromart-ai-centroids/1.0' },
        signal: AbortSignal.timeout(90_000),
      });
      if (res.ok) return (await res.json()).results.bindings.map((b) => ({ code: b.code.value, coord: b.coord.value }));
      console.error(`Wikidata answered ${res.status}`);
    } catch (e) {
      console.error(e.name === 'TimeoutError' ? 'timed out' : e.message);
    }
    if (attempt >= 2) throw new Error('Wikidata did not answer after 2 retries');
    await sleep(30_000);
  }
}

const { values } = parseArgs({ options: { regions: { type: 'string' }, out: { type: 'string', default: 'src/lib/area/kecamatan-centroids.json' } } });
if (!values.regions) throw new Error('--regions <path to regions.json> is required');
const known = JSON.parse(readFileSync(values.regions, 'utf8')).adm3.map((r) => r.c);
const { centroids, unmatched, outside } = buildCentroids(await ask(), known);
for (const prov of ['31', '32', '36']) {
  const total = known.filter((c) => c.startsWith(prov)).length;
  console.log(`${prov}: ${Object.keys(centroids).filter((c) => c.startsWith(prov)).length} of ${total} matched`);
  const miss = unmatched.filter((c) => c.startsWith(prov));
  if (miss.length) console.log(`${prov} unmatched: ${miss.join(' ')}`);
}
if (outside.length) console.log(`outside the box, dropped: ${outside.join(' ')}`);
writeFileSync(values.out, `${JSON.stringify(centroids).replace(/\],"/g, '],\n"')}\n`);
console.log(`wrote ${Object.keys(centroids).length} centroids to ${values.out}`);
