// End to end on the synthetic fixtures: the pipeline against golden candidate files, then the
// CLI into a temp dir, and the guards that keep real data out of git.
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { assertSafeOut, main } from './cli.mjs';
import { parseDepots } from './depots.mjs';
import { runPipeline } from './pipeline.mjs';

const FIX = fileURLToPath(new URL('./fixtures/', import.meta.url));
const REPO = resolve(FIX, '..', '..', '..');
const read = (f) => readFileSync(join(FIX, f), 'utf8');
const nd = (f) => read(f).split('\n').filter(Boolean).map((l) => JSON.parse(l));
const input = () => ({
  overture: nd('overture.ndjson'), osm: nd('osm.ndjson'), fsq: nd('fsq.ndjson'),
  regions: JSON.parse(read('regions.json')), depots: parseDepots(read('depots.csv')),
  runDate: '2026-11-27', release: '2026-11-18.0',
});

describe('pipeline on fixtures', () => {
  const result = runPipeline(input());
  it('matches the golden candidate files', () => {
    for (const f of result.files) expect(f.csv, f.name).toBe(read(`golden/${f.name}`));
    expect(readdirSync(join(FIX, 'golden')).sort()).toEqual(result.files.map((f) => f.name).sort());
  });
  it('counts what it dropped, by reason', () => {
    expect(result.report.dropped).toMatchObject({
      noName: 1, noRegion: 1, unlicensed: 1, closed: 2, lowConfidence: 1, excludedDataset: 1,
    });
    expect(result.report.landlineOrInvalid).toBe(1);
    expect(result.report).toMatchObject({ thirdPartyCostIdr: 0, paidServicesUsed: [] });
  });
  it('keeps the competitor and the reseller out of every B2B file', () => {
    const b2b = result.files.filter((f) => f.name !== 'agen-galon-01.csv').map((f) => f.csv).join('');
    expect(b2b).not.toContain('Depot Air Contoh Segar');
    expect(b2b).not.toContain('Agen Galon Fiktif');
  });
  it('excluding OSM rebuilds the files without an ODbL row', () => {
    const r = runPipeline({ ...input(), excludeSources: ['osm'] });
    expect(r.files.map((f) => f.csv).join('')).not.toContain('ODbL-1.0');
    expect(r.report.dropped.excludedSource).toBe(9);
  });
  it('the report and the unmapped file carry no name and no phone', () => {
    const text = JSON.stringify(result.report) + result.unmappedCsv;
    expect(text).not.toMatch(/Contoh|Fiktif|\+62/);
  });
});

describe('cli build into a temp dir', () => {
  it('writes the candidate files, the report and the work file', async () => {
    const root = mkdtempSync(join(tmpdir(), 'area-'));
    for (const d of ['in', 'cache', 'raw']) mkdirSync(join(root, d));
    copyFileSync(join(FIX, 'depots.csv'), join(root, 'in', 'depots.csv'));
    copyFileSync(join(FIX, 'regions.json'), join(root, 'cache', 'regions.json'));
    for (const f of ['overture', 'osm', 'fsq']) copyFileSync(join(FIX, `${f}.ndjson`), join(root, 'raw', `${f}.ndjson`));
    expect(await main(['build', '--out', root])).toBe(0);
    const cand = join(root, 'out', 'candidates');
    expect(readdirSync(cand).sort()).toEqual(['JKT-01-01.csv', 'JKT-02-01.csv', 'agen-galon-01.csv', 'opportunity-01.csv']);
    expect(existsSync(join(root, 'out', 'run-report.json'))).toBe(true);
    expect(existsSync(join(root, 'work', 'businesses.ndjson'))).toBe(true);
    const report = JSON.parse(readFileSync(join(root, 'out', 'run-report.json'), 'utf8'));
    expect(report.thirdPartyCostIdr).toBe(0);
  });
});

describe('guards', () => {
  it('refuses an --out inside the repository other than .area-data', () => {
    expect(() => assertSafeOut(REPO, 'src')).toThrow(/tracked directory/);
    expect(() => assertSafeOut(REPO, '.')).toThrow();
    expect(assertSafeOut(REPO, '.area-data')).toBe(join(REPO, '.area-data'));
    expect(assertSafeOut(REPO, '.area-data/sub')).toBe(join(REPO, '.area-data', 'sub'));
    expect(assertSafeOut(REPO, join(tmpdir(), 'x'))).toBe(join(tmpdir(), 'x'));
  });
  it('.gitignore lists /.area-data/ and no data file is tracked', () => {
    expect(readFileSync(join(REPO, '.gitignore'), 'utf8').split(/\r?\n/)).toContain('/.area-data/');
    const tracked = execFileSync('git', ['ls-files'], { cwd: REPO, encoding: 'utf8' }).split('\n').filter(Boolean);
    expect(tracked.filter((f) => f.startsWith('.area-data/'))).toEqual([]);
    const strays = tracked.filter(
      (f) => (/\.(ndjson|pbf|xlsx)$/.test(f) || f.includes('market-aggregates')) && !f.startsWith('scripts/area/fixtures/'),
    );
    expect(strays).toEqual([]);
  });
});
