// CSV, depots, candidate files, extract SQL and Overpass: no network, no DuckDB.
import { describe, expect, it } from 'vitest';
import { CANDIDATE_COLUMNS, candidateCsv, fileStem, groupCandidates, planFiles } from './candidates.mjs';
import { parseCsv, toCsv } from './csv.mjs';
import { assignDepot, bboxFromDepots, missingDepotColumns, parseArea, parseDepots } from './depots.mjs';
import {
  categoryField, fsqSql, osmPbfSql, overtureSql, parseBbox, sqlPath, validateBbox, validateRelease,
} from './extract-sql.mjs';
import { buildQueries, fetchOverpass } from './overpass.mjs';
import { compileRules } from './categories.mjs';

const BBOX = { west: 106.3, south: -6.8, east: 107.2, north: -5.9 };

describe('csv', () => {
  it('writes a BOM, CRLF, quotes only where needed and never prints null', () => {
    const text = toCsv(['a', 'b'], [{ a: 'x,y', b: null }, { a: 'say "hi"', b: undefined }, { a: 'two\nlines', b: 1 }]);
    expect(text.charCodeAt(0)).toBe(0xfeff);
    expect(text.slice(1)).toBe('a,b\r\n"x,y",\r\n"say ""hi""",\r\n"two\nlines",1\r\n');
    expect(text).not.toMatch(/null|undefined/);
  });
  it('reads quotes, CRLF, a BOM and a semicolon header', () => {
    const { headers, rows } = parseCsv(toCsv(['a', 'b'], [{ a: 'x,y', b: 'q"r' }]));
    expect(headers).toEqual(['a', 'b']);
    expect(rows).toEqual([{ a: 'x,y', b: 'q"r' }]);
    expect(parseCsv('a;b\n1;2\n').rows).toEqual([{ a: '1', b: '2' }]);
  });
});

describe('depots', () => {
  const csv = [
    'code,name,ownershipType,lat,lng,serviceRadiusKm,paymentBankAccountNumber,areaLayanan',
    'A-1,Satu,HKP,-6.25,106.82,3,0000000000,',
    'B-2,Dua,WARALABA,-6.25,106.88,5,0000000000,"-6.28,106.86|-6.28,106.90|-6.22,106.90|-6.22,106.86"',
    'C-3,Rusak,HKP,abc,106.9,5,,',
    'DEMO-01,Depot Demo,HKP,-8.438,112.686,3,,',
    'demo-02,Demo kecil,HKP,-8.438,112.686,3,,',
  ].join('\r\n');
  const depots = parseDepots(csv);
  it('reads only what it needs, never carries bank data, and skips the Play reviewer depot', () => {
    expect(depots.map((d) => d.code)).toEqual(['A-1', 'B-2', 'C-3']);
    expect(JSON.stringify(depots)).not.toMatch(/0000000000|payment/i);
    expect(depots[1].serviceArea[0]).toHaveLength(4);
    expect(depots[2].lat).toBeNaN();
  });
  it('names missing columns and refuses the file', () => {
    expect(missingDepotColumns(['code', 'lat'])).toEqual(['lng', 'serviceRadiusKm']);
    expect(() => parseDepots('code,lat\r\nA,1\r\n')).toThrow(/lacks columns/);
  });
  it('reads a drawn area like the platform: bad rings mean no area', () => {
    expect(parseArea('-6.2,106.8|-6.2,107.0|-6.0,107.0#-6.1,106.9|-6.1,107|-6,107')).toHaveLength(2);
    expect(parseArea('-6.2,106.8|-6.2,107.0')).toBeNull();
    expect(parseArea('x,y|1,2|3,4')).toBeNull();
    expect(parseArea('')).toBeNull();
  });
  it('assigns the owner depot, or the nearest depot for an opportunity', () => {
    expect(assignDepot(-6.25, 106.82, depots)).toMatchObject({ ownerDepotCode: 'A-1', distanceKm: 0 });
    expect(assignDepot(-6.25, 106.88, depots).ownerDepotCode).toBe('B-2');
    const far = assignDepot(-6.29, 106.87, depots);
    expect(far.ownerDepotCode).toBe('');
    expect(far.nearestDepotCode).toBe('B-2');
    expect(far.distanceKm).toBeGreaterThan(0);
    expect(assignDepot(0, 0, [])).toEqual({ ownerDepotCode: '', nearestDepotCode: '', distanceKm: null });
  });
  it('derives a bbox of depots plus the margin', () => {
    const b = bboxFromDepots(depots, 15);
    expect(b.west).toBeLessThan(106.82);
    expect(b.east).toBeGreaterThan(106.9);
    expect(bboxFromDepots([depots[2]], 15)).toBeNull();
  });
});

describe('candidate files', () => {
  const biz = (i, o = {}) => ({
    name: `Usaha ${String(i).padStart(4, '0')}`, category: 'salon', kind: 'b2b', categoryConfidence: 0.9, address: '', phone: '',
    lat: -6.2, lng: 106.8, kecamatanCode: '1', kelurahanCode: '2', gridCell: '1:1', ownerDepotCode: 'D-1', distanceKm: 1,
    source: 'overture', license: 'CDLA-Permissive-2.0', sourceId: `s${i}`, sourceDataset: 'Meta', sourceUpdated: '', alsoIn: '', ...o,
  });
  it('has the exact AREA-1 columns, in order', () => {
    expect(CANDIDATE_COLUMNS.join(',')).toBe(
      'name,category,address,phone,lat,lng,kecamatanCode,kelurahanCode,gridCell,ownerDepotCode,distanceKm,source,license,sourceId,sourceDataset,sourceUpdated,fetchedDate,categoryConfidence,alsoIn',
    );
    expect(candidateCsv([biz(1)], '2026-11-27').split('\r\n')[0].slice(1)).toBe(CANDIDATE_COLUMNS.join(','));
  });
  it('sorts by category priority, then distance, then name', () => {
    const rows = [
      biz(1, { category: 'salon', distanceKm: 0.1 }),
      biz(2, { category: 'kos', distanceKm: 5 }),
      biz(3, { category: 'kos', distanceKm: 1, name: 'B' }),
      biz(4, { category: 'kos', distanceKm: 1, name: 'A' }),
    ];
    const [rowsOut] = [...groupCandidates(rows).values()];
    expect(rowsOut.map((r) => r.name)).toEqual(['A', 'B', expect.any(String), expect.any(String)]);
    expect(rowsOut.map((r) => r.category)).toEqual(['kos', 'kos', 'kos', 'salon']);
  });
  it('caps a file at 500 rows (700 generated) and splits into parts on request', () => {
    const rows = Array.from({ length: 700 }, (_, i) => biz(i));
    const groups = groupCandidates(rows);
    expect(planFiles(groups).map((f) => [f.name, f.rows.length])).toEqual([['D-1-01.csv', 500]]);
    expect(planFiles(groups, { maxRows: 9999 })[0].rows).toHaveLength(500);
    expect(planFiles(groups, { parts: 2 }).map((f) => [f.name, f.rows.length])).toEqual([['D-1-01.csv', 500], ['D-1-02.csv', 200]]);
    expect(planFiles(groups, { maxRows: 100, parts: 2 }).map((f) => f.rows.length)).toEqual([100, 100]);
  });
  it('names the file after a safe form of a code with spaces, and the rows keep the exact code', () => {
    const groups = groupCandidates([biz(1, { ownerDepotCode: 'BGR-Bojong Kulur' }), biz(2, { ownerDepotCode: '../x' })]);
    expect(planFiles(groups).map((f) => f.name)).toEqual(['BGR-Bojong_Kulur-01.csv', '_x-01.csv']);
    expect(groups.get('BGR-Bojong_Kulur')[0].ownerDepotCode).toBe('BGR-Bojong Kulur');
    expect(fileStem('A.B/C D')).toBe('A_B_C_D');
    expect(() => groupCandidates([biz(1, { ownerDepotCode: 'A B' }), biz(2, { ownerDepotCode: 'A_B' })])).toThrow(/"A B" and "A_B" would share the file name A_B/);
  });
  it('refuses codes whose file names differ only by case, and a code that takes the tool\'s own file name', () => {
    expect(() => groupCandidates([biz(1, { ownerDepotCode: 'A-1' }), biz(2, { ownerDepotCode: 'a-1' })])).toThrow(/"A-1" and "a-1" would share the file name a-1/);
    expect(() => groupCandidates([biz(1, { ownerDepotCode: 'Opportunity' })])).toThrow(/"Opportunity" would take the tool's own file name Opportunity/);
    expect(() => groupCandidates([biz(1, { ownerDepotCode: 'agen galon' })])).not.toThrow();
  });
  it('sends a business with no serving depot to the opportunity file, a reseller to the agen file', () => {
    const groups = groupCandidates([
      biz(1, { ownerDepotCode: '' }),
      biz(2, { category: 'agen_galon', kind: 'reseller' }),
      biz(3, { category: 'depot_air', kind: 'competitor' }),
      biz(4, { category: 'unmapped', kind: 'unmapped', categoryConfidence: 0 }),
      biz(5, { categoryConfidence: 0.5 }),
    ]);
    expect([...groups.keys()].sort()).toEqual(['agen-galon', 'opportunity']);
    expect(planFiles(groups).map((f) => f.name)).toEqual(['agen-galon-01.csv', 'opportunity-01.csv']);
  });
  it('keeps a code with path characters out of the path: the file name is a safe stem', () => {
    expect(planFiles(groupCandidates([biz(1, { ownerDepotCode: '..\\x' })])).map((f) => f.name)).toEqual(['_x-01.csv']);
  });
  it('throws on a row without a source or a licence', () => {
    expect(() => candidateCsv([biz(1, { source: '' })], '2026-11-27')).toThrow(/source/);
    expect(() => candidateCsv([biz(1, { license: '' })], '2026-11-27')).toThrow(/license/);
    expect(() => candidateCsv([biz(1, { license: 'CC-BY-NC-4.0' })], '2026-11-27')).toThrow(/license/);
    expect(() => candidateCsv([biz(1, { source: 'google' })], '2026-11-27')).toThrow(/source/);
  });
  it('writes numbers fixed, fills fetchedDate, and prints no null', () => {
    const text = candidateCsv([biz(1, { distanceKm: null, address: 'Jl. A, No 1' })], '2026-11-27');
    expect(text).toContain('"Jl. A, No 1"');
    expect(text).toContain('-6.200000,106.800000');
    expect(text).toContain('2026-11-27');
    expect(text).not.toMatch(/null|undefined|NaN/);
  });
});

describe('extract SQL', () => {
  const field = 'taxonomy';
  const all = [
    overtureSql({ release: '2026-11-18.0', bbox: BBOX, field, outFile: 'out/o.ndjson' }),
    osmPbfSql({ pbf: 'cache/x.pbf', bbox: BBOX, outFile: 'out/m.ndjson' }),
    fsqSql({ dir: 'in/fsq', bbox: BBOX, outFile: 'out/f.ndjson' }),
  ];
  it('reads the PBF with the shipped osmconf.ini and keeps the area categories', () => {
    const sql = all[1];
    expect(sql.match(/open_options=\['CONFIG_FILE=[^']*\/data\/osmconf\.ini'\]/g)).toHaveLength(2);
    expect(sql).toMatch(/NULL::VARCHAR AS amenity, NULL::VARCHAR AS shop/);
    expect(sql).toMatch(/AS lng,\s+amenity, shop, leisure, tourism, building, office, craft\s+FROM ST_Read\('cache\/x\.pbf', layer='multipolygons'/);
  });
  it('lists columns and never selects everything, a review or a rating', () => {
    for (const sql of all) {
      expect(sql).not.toMatch(/select\s+\*/i);
      expect(sql).not.toMatch(/,\s*\*\s*(,|from)/i);
      expect(sql).not.toMatch(/\b(reviews?|ratings?|popularity|photos?|email|operator)\b/i);
    }
  });
  it('validates the release id', () => {
    expect(validateRelease('2026-11-18.0')).toBe('2026-11-18.0');
    expect(() => validateRelease("2026-11-18.0'; DROP")).toThrow();
    expect(() => validateRelease('latest')).toThrow();
  });
  it('validates the bbox and rejects an injection attempt', () => {
    expect(parseBbox('106.35,-6.80,107.25,-5.95')).toEqual({ west: 106.35, south: -6.8, east: 107.25, north: -5.95 });
    expect(() => parseBbox('1,2,3')).toThrow();
    expect(() => parseBbox('1,2,3,1 OR 1=1')).toThrow();
    expect(() => validateBbox({ ...BBOX, west: '106; DROP TABLE x' })).toThrow();
    expect(() => validateBbox({ west: 107, south: -6, east: 106, north: -5 })).toThrow();
    expect(() => overtureSql({ release: '2026-11-18.0', bbox: { ...BBOX, east: 'x' }, field, outFile: 'a' })).toThrow();
  });
  it('refuses an unsafe path and an unknown category field', () => {
    expect(() => sqlPath("a'b")).toThrow();
    expect(() => sqlPath('a;b')).toThrow();
    expect(sqlPath('C:\\x\\y.ndjson')).toBe('C:/x/y.ndjson');
    expect(() => overtureSql({ release: '2026-11-18.0', bbox: BBOX, field: 'x; y', outFile: 'a' })).toThrow();
  });
  it('picks taxonomy or categories and fails loudly on a missing column', () => {
    const base = ['names', 'confidence', 'phones', 'addresses', 'sources', 'operating_status', 'bbox'];
    expect(categoryField([...base, 'taxonomy'])).toBe('taxonomy');
    expect(categoryField([...base, 'categories'])).toBe('categories');
    expect(() => categoryField(base)).toThrow(/neither/);
    expect(() => categoryField(['taxonomy'])).toThrow(/lacks columns/);
  });
});

describe('overpass', () => {
  it('builds one query per tag family from the category map, bbox as south,west,north,east', () => {
    const queries = buildQueries(BBOX, compileRules());
    expect(queries.length).toBeGreaterThanOrEqual(5);
    expect(queries[0]).toContain('(-6.8,106.3,-5.9,107.2)');
    expect(queries.every((q) => q.endsWith('out center tags;'))).toBe(true);
    expect(() => buildQueries(BBOX, [{ source: 'osm', match: { tag: 'a"b', in: ['x'] } }])).toThrow(/unsafe/);
  });
  it('goes one query at a time, waits 30 s after a 429, and maps elements to rows', async () => {
    const calls = [];
    const waits = [];
    const answers = [
      { status: 429 },
      { status: 200, body: { elements: [{ type: 'node', id: 1, lat: -6.2, lon: 106.8, tags: { name: 'A' } }, { type: 'way', id: 2, center: { lat: -6.3, lon: 106.9 }, tags: {} }, { type: 'relation', id: 3 }] } },
      { status: 200, body: { elements: [] } },
    ];
    const fake = async (_url, init) => {
      calls.push(init.headers['User-Agent']);
      const a = answers[calls.length - 1];
      return { status: a.status, ok: a.status === 200, json: async () => a.body };
    };
    const rows = await fetchOverpass(['q1', 'q2'], { fetch: fake, sleep: async (ms) => waits.push(ms), userAgent: 'test-agent' });
    expect(waits).toEqual([30000]);
    expect(calls).toEqual(['test-agent', 'test-agent', 'test-agent']);
    expect(rows).toEqual([
      { id: 'node/1', lat: -6.2, lng: 106.8, tags: { name: 'A' }, timestamp: undefined },
      { id: 'way/2', lat: -6.3, lng: 106.9, tags: {}, timestamp: undefined },
    ]);
  });
  it('gives up after repeated 429', async () => {
    const fake = async () => ({ status: 429, ok: false });
    await expect(fetchOverpass(['q'], { fetch: fake, sleep: async () => {}, userAgent: 'x', maxRetries: 1 })).rejects.toThrow(/429/);
  });
});
