// Overpass client for dev runs (spec 2.2): sequential, identifying User-Agent, 30 s pause after
// 429 or 406. The public instance is not for the monthly production run; the PBF route is.
import { validateBbox } from './extract-sql.mjs';
import { filterOsmTags } from './normalize.mjs';

const ENDPOINT = 'https://overpass-api.de/api/interpreter';
export const OVERPASS_TIMEOUT_MS = 330_000; // the query's own [timeout:300] plus slack
const SAFE = /^[a-z0-9_:]+$/;

/** One query per tag family, with the values the category map can use (never operator or email tags). */
export function buildQueries(bbox, rules) {
  const b = validateBbox(bbox);
  const families = new Map();
  for (const r of rules) {
    if (r.source !== 'osm' || !r.match.tag) continue;
    for (const v of [r.match.tag, ...r.match.in]) if (!SAFE.test(v)) throw new Error(`unsafe OSM tag: ${v}`);
    const set = families.get(r.match.tag) ?? new Set();
    r.match.in.forEach((v) => set.add(v));
    families.set(r.match.tag, set);
  }
  return [...families].map(
    ([tag, values]) =>
      `[out:json][timeout:300];nwr["${tag}"~"^(${[...values].join('|')})$"]["name"](${b.south},${b.west},${b.north},${b.east});out center tags;`,
  );
}

/** Overpass elements to the raw OSM row shape normalizeOsm reads. */
export function elementsToRows(elements) {
  return elements
    .map((el) => ({
      id: `${el.type}/${el.id}`,
      lat: el.lat ?? el.center?.lat,
      lng: el.lon ?? el.center?.lon,
      tags: filterOsmTags(el.tags ?? {}),
      timestamp: el.timestamp,
    }))
    .filter((r) => r.lat !== undefined && r.lng !== undefined);
}

/**
 * @param {string[]} queries
 * @param {{fetch?: typeof fetch, sleep?: (ms:number)=>Promise<void>, userAgent: string, maxRetries?: number}} opts
 */
export async function fetchOverpass(queries, opts) {
  const doFetch = opts.fetch ?? fetch;
  const sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  const rows = [];
  for (const query of queries) {
    for (let attempt = 0; ; attempt += 1) {
      let res;
      try {
        res = await doFetch(ENDPOINT, {
          method: 'POST',
          headers: { 'User-Agent': opts.userAgent, 'Content-Type': 'application/x-www-form-urlencoded' },
          body: `data=${encodeURIComponent(query)}`,
          signal: AbortSignal.timeout(opts.timeoutMs ?? OVERPASS_TIMEOUT_MS),
        });
      } catch (e) {
        // A network error or a timeout is retried like a busy server, a bounded number of times.
        if (attempt >= (opts.maxRetries ?? 3)) {
          throw new Error(`Overpass request failed: ${e?.name === 'TimeoutError' ? 'timed out' : e?.message}`);
        }
        await sleep(30_000);
        continue;
      }
      if (res.status === 429 || res.status === 406 || res.status >= 500) {
        if (attempt >= (opts.maxRetries ?? 3)) throw new Error(`Overpass kept answering ${res.status}`);
        await sleep(30_000);
        continue;
      }
      if (!res.ok) throw new Error(`Overpass answered ${res.status}`);
      rows.push(...elementsToRows((await res.json()).elements ?? []));
      break;
    }
  }
  return rows;
}
