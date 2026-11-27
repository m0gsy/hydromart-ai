// Review fixes: timeouts and retries, CSV injection, every Overture source judged, regions pin,
// out-dir git guard, reserved depot codes, OSM tag allow-list, AllThePlaces.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { assertNotInTrackedTree, checkRegionsHash, fetchLatestRelease } from './cli.mjs';
import { candidateCsv } from './candidates.mjs';
import { toCsv } from './csv.mjs';
import { parseDepots } from './depots.mjs';
import { normalizeOverture, normalizeOsm, sanitizeOsmRow } from './normalize.mjs';
import { elementsToRows, fetchOverpass } from './overpass.mjs';
import { runPipeline } from './pipeline.mjs';

const FIX = fileURLToPath(new URL('./fixtures/', import.meta.url));
const ctx = { bbox: null, minConfidence: 0.5, excludeDatasets: new Set(['alltheplaces']) };
const timeoutError = () => new DOMException('timed out', 'TimeoutError');

describe('network timeouts and retries', () => {
  it('names a STAC timeout and a STAC 500', async () => {
    await expect(fetchLatestRelease(async () => { throw timeoutError(); })).rejects.toThrow(/timed out.*--release/);
    await expect(fetchLatestRelease(async () => ({ ok: false, status: 500 }))).rejects.toThrow(/HTTP 500/);
    expect(await fetchLatestRelease(async () => ({ ok: true, json: async () => ({ latest: '2026-11-18.0' }) }))).toBe('2026-11-18.0');
  });
  it('passes an abort signal to every Overpass request', async () => {
    let signal;
    await fetchOverpass(['q'], {
      userAgent: 'x',
      fetch: async (_u, init) => { signal = init.signal; return { status: 200, ok: true, json: async () => ({}) }; },
    });
    expect(signal).toBeInstanceOf(AbortSignal);
  });
  it('retries a 503 and a network error, then succeeds', async () => {
    const waits = [];
    const steps = [() => ({ status: 503, ok: false }), () => { throw new TypeError('fetch failed'); }, () => ({ status: 200, ok: true, json: async () => ({ elements: [] }) })];
    let i = 0;
    const rows = await fetchOverpass(['q'], { userAgent: 'x', sleep: async (ms) => waits.push(ms), fetch: async () => steps[i++]() });
    expect(rows).toEqual([]);
    expect(waits).toEqual([30000, 30000]);
  });
  it('turns a timeout into a clear error after bounded attempts', async () => {
    let calls = 0;
    await expect(
      fetchOverpass(['q'], { userAgent: 'x', maxRetries: 2, sleep: async () => {}, fetch: async () => { calls += 1; throw timeoutError(); } }),
    ).rejects.toThrow(/timed out/);
    expect(calls).toBe(3);
  });
});

describe('csv injection', () => {
  it('prefixes a formula cell with a quote and leaves exempt columns alone', () => {
    const text = toCsv(['name', 'phone'], [{ name: '=HYPERLINK(1)', phone: '+628111111111' }, { name: '@x', phone: '' }, { name: '-5', phone: '' }], ['phone']);
    expect(text).toContain("'=HYPERLINK(1),+628111111111");
    expect(text).toContain("'@x,");
    expect(text).toContain("'-5,");
  });
  it('keeps candidate numbers, grid cell and phone as they are', () => {
    const row = {
      name: '=cmd', category: 'kos', address: '+x', phone: '+628111111111', lat: -6.2, lng: 106.8, gridCell: '-695:11868', distanceKm: 1,
      source: 'osm', license: 'ODbL-1.0', sourceId: 'node/1', categoryConfidence: 0.9,
    };
    const line = candidateCsv([row], '2026-11-27').split('\r\n')[1];
    expect(line.startsWith("'=cmd,kos,'+x,+628111111111,-6.200000,106.800000,,,-695:11868,")).toBe(true);
  });
});

describe('every Overture source is judged', () => {
  const base = { id: 'a', name: 'Toko', category: 'shop', confidence: 0.9, lat: -6.2, lng: 106.8, phones: [] };
  it('drops a row with any excluded or unlicensed entry', () => {
    expect(normalizeOverture({ ...base, sources: [{ dataset: 'Meta' }, { dataset: 'AllThePlaces' }] }, ctx).drop).toBe('excludedDataset');
    expect(normalizeOverture({ ...base, sources: [{ dataset: 'Meta' }, { dataset: 'Nobody' }] }, ctx).drop).toBe('unlicensed');
    expect(normalizeOverture({ ...base, sources: [{ dataset: 'Meta' }, { dataset: 'Meta', license: 'proprietary' }] }, ctx).drop).toBe('unlicensed');
  });
  it('lists every licence when all entries are fine', () => {
    const { record } = normalizeOverture({ ...base, sources: [{ dataset: 'Meta' }, { dataset: 'Foursquare' }] }, ctx);
    expect(record.license).toBe('CDLA-Permissive-2.0;Apache-2.0');
  });
  it('AllThePlaces is unlicensed on its own and cannot be included', () => {
    expect(() => runPipeline({ regions: { adm3: [], adm4: [] }, depots: [], runDate: 'x', includeDatasets: ['AllThePlaces'] })).toThrow(/cannot be included/);
  });
});

describe('regions pin', () => {
  it('is a no-op while nothing is pinned', () => {
    expect(() => checkRegionsHash(join(FIX, 'regions.json'))).not.toThrow();
  });
  it('refuses a mismatch unless allowed', () => {
    const dir = mkdtempSync(join(tmpdir(), 'area-pin-'));
    const pin = join(dir, 'regions.sha256');
    writeFileSync(pin, ['# comment', `${'0'.repeat(64)}  regions.json`].join(String.fromCharCode(10)));
    expect(() => checkRegionsHash(join(FIX, 'regions.json'), false, pin)).toThrow(/pinned sha256/);
    expect(() => checkRegionsHash(join(FIX, 'regions.json'), true, pin)).not.toThrow();
    const good = createHash('sha256').update(readFileSync(join(FIX, 'regions.json'))).digest('hex');
    writeFileSync(pin, good + '  regions.json');
    expect(() => checkRegionsHash(join(FIX, 'regions.json'), false, pin)).not.toThrow();
  });
});

describe('out dir inside a git work tree', () => {
  it('refuses a folder that is not ignored and accepts one that is', () => {
    const repo = mkdtempSync(join(tmpdir(), 'area-git-'));
    execFileSync('git', ['init', '-q'], { cwd: repo });
    writeFileSync(join(repo, '.gitignore'), '/data/\n');
    expect(() => assertNotInTrackedTree(join(repo, 'other', 'sub'))).toThrow(/not ignored/);
    expect(() => assertNotInTrackedTree(join(repo, 'data'))).not.toThrow();
    expect(() => assertNotInTrackedTree(join(repo, 'data', 'deep', 'er'))).not.toThrow();
    expect(() => assertNotInTrackedTree(join(tmpdir(), 'area-nowhere', 'x'))).not.toThrow();
  });
});

describe('reserved depot codes', () => {
  it('rejects a code that is a fixed file stem, any case', () => {
    const csv = (code) => `code,lat,lng,serviceRadiusKm\r\n${code},-6.2,106.8,5\r\n`;
    expect(() => parseDepots(csv('opportunity'))).toThrow(/collides/);
    expect(() => parseDepots(csv('Agen-Galon'))).toThrow(/collides/);
    expect(parseDepots(csv('JKT-01'))).toHaveLength(1);
  });
});

describe('OSM tag allow-list', () => {
  const tags = { name: 'A', amenity: 'school', phone: '1', 'addr:street': 'S', operator: 'Pak X', email: 'a@b.c', 'contact:email': 'a@b.c', 'contact:mobile': '2' };
  it('drops operator and email tags from Overpass and from GDAL rows', () => {
    expect(Object.keys(elementsToRows([{ type: 'node', id: 1, lat: 1, lon: 1, tags }])[0].tags).sort()).toEqual(['addr:street', 'amenity', 'contact:mobile', 'name', 'phone']);
    const row = sanitizeOsmRow({ id: 'node/1', lat: 1, lng: 1, other_tags: '"operator"=>"Pak X","contact:email"=>"a@b.c","religion"=>"muslim"', name: 'A', amenity: 'school' });
    expect(row.tags).toEqual({ religion: 'muslim', name: 'A', amenity: 'school' });
    expect(normalizeOsm({ id: 'node/1', lat: -6.2, lng: 106.8, tags }, ctx).record.rawCategories).toEqual(['amenity=school']);
  });
});
