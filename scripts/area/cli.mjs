#!/usr/bin/env node
// AREA-T1: the open-data prospect tool. `npm run area -- <doctor|extract|build|aggregate|excel|all> [options]`.
// All file I/O lives here; the stages are pure (pipeline.mjs and friends). Nothing this prints
// holds a name or a phone, and everything it writes lives under .area-data/ (gitignored).
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, readdirSync,
  realpathSync, renameSync, statSync, statfsSync, unlinkSync, utimesSync, writeFileSync,
} from 'node:fs';
import { createInterface } from 'node:readline';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline as streamPipeline } from 'node:stream/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { compileRules } from './categories.mjs';
import { missingDepotColumns, parseDepots, bboxFromDepots } from './depots.mjs';
import { parseCsv } from './csv.mjs';
import {
  categoryField, fsqSql, osmPbfSql, overtureSql, parseBbox, runDuckdb, schemaSql, validateRelease,
} from './extract-sql.mjs';
import { jakartaDate, sanitizeOsmRow } from './normalize.mjs';
import { buildQueries, fetchOverpass } from './overpass.mjs';
import { aggregate } from './aggregate.mjs';
import { buildWorkbook } from './excel.mjs';
import { runPipeline } from './pipeline.mjs';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const STAC_TIMEOUT_MS = 30_000;
export const PBF_TIMEOUT_MS = 30 * 60_000;
const STAC_URL = 'https://stac.overturemaps.org/catalog.json';
const PBF_URL = 'https://download.geofabrik.de/asia/indonesia/java-latest.osm.pbf';
const USER_AGENT = 'hydromart-area-tool/1 (internal monthly prospect data refresh)';

const OPTIONS = {
  out: { type: 'string' },
  depots: { type: 'string' },
  regions: { type: 'string' },
  bbox: { type: 'string' },
  release: { type: 'string' },
  sources: { type: 'string', default: 'overture,osm' },
  osm: { type: 'string', default: 'pbf' },
  fsq: { type: 'string' },
  'min-confidence': { type: 'string', default: '0.5' },
  'include-datasets': { type: 'string', default: '' },
  'exclude-sources': { type: 'string', default: '' },
  'min-category-confidence': { type: 'string', default: '0.6' },
  'allow-regions-mismatch': { type: 'boolean', default: false },
  'max-rows': { type: 'string', default: '500' },
  parts: { type: 'string', default: '1' },
  'no-prospects': { type: 'boolean', default: false },
};

/** The data root must be .area-data inside the repo, or a place outside the repo altogether. */
export function assertSafeOut(repoRoot, outDir) {
  const abs = resolve(repoRoot, outDir);
  const rel = relative(repoRoot, abs);
  if (rel === '') throw new Error('--out cannot be the repository root');
  const inside = !rel.startsWith('..') && !isAbsolute(rel);
  if (inside && rel !== '.area-data' && !rel.startsWith(`.area-data${sep}`)) {
    throw new Error(`--out ${outDir} is inside a tracked directory; use .area-data/ or a path outside the repository`);
  }
  return abs;
}

const num = (name, v, { min, max } = {}) => {
  const n = Number(v);
  if (!Number.isFinite(n) || (min !== undefined && n < min) || (max !== undefined && n > max)) {
    throw new Error(`--${name} must be a number${min !== undefined ? ` >= ${min}` : ''}${max !== undefined ? ` <= ${max}` : ''}`);
  }
  return n;
};
const list = (s) => s.split(',').map((x) => x.trim()).filter(Boolean);
const ensure = (dir) => mkdirSync(dir, { recursive: true });

async function readNdjson(file) {
  const rows = [];
  const rl = createInterface({ input: createReadStream(file, 'utf8'), crlfDelay: Infinity });
  for await (const line of rl) if (line.trim()) rows.push(JSON.parse(line));
  return rows;
}

const sha256 = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');

async function downloadIfStale(url, dest, maxAgeDays = 30) {
  const headers = { 'User-Agent': USER_AGENT };
  if (existsSync(dest)) {
    const { mtime } = statSync(dest);
    if (Date.now() - mtime.getTime() < maxAgeDays * 86_400_000) return;
    headers['If-Modified-Since'] = mtime.toUTCString();
  }
  let res;
  try {
    res = await fetch(url, { headers, signal: AbortSignal.timeout(PBF_TIMEOUT_MS) });
  } catch (e) {
    throw new Error(`PBF download failed: ${e?.name === 'TimeoutError' ? 'timed out' : e?.message}`);
  }
  if (res.status === 304) {
    utimesSync(dest, new Date(), new Date());
    return;
  }
  if (!res.ok || !res.body) throw new Error(`download failed: HTTP ${res.status}`);
  const tmp = `${dest}.part`;
  await streamPipeline(Readable.fromWeb(res.body), createWriteStream(tmp));
  renameSync(tmp, dest);
}

/** The newest Overture release id from the STAC catalog; a clear error on a timeout or a bad answer. */
export async function fetchLatestRelease(doFetch = fetch, timeoutMs = STAC_TIMEOUT_MS) {
  let res;
  try {
    res = await doFetch(STAC_URL, { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(timeoutMs) });
  } catch (e) {
    throw new Error(`Overture STAC catalog request failed: ${e?.name === 'TimeoutError' ? 'timed out' : e?.message}; pass --release`);
  }
  if (!res.ok) throw new Error(`Overture STAC catalog answered HTTP ${res.status}; pass --release`);
  const { latest } = await res.json();
  if (!latest) throw new Error('Overture STAC catalog names no latest release; pass --release');
  return latest;
}

/** Throws unless regions.json matches the pinned sha256 (when one is pinned), or the mismatch is allowed. */
export function checkRegionsHash(file, allowMismatch = false, pinFile = new URL('./data/regions.sha256', import.meta.url)) {
  const pinned = readFileSync(pinFile, 'utf8')
    .split('\n').find((l) => l.trim() && !l.startsWith('#'))?.trim().split(/\s+/)[0];
  if (pinned && pinned !== sha256(file) && !allowMismatch) {
    throw new Error(`${file} does not match the pinned sha256 in data/regions.sha256; rerun with --allow-regions-mismatch if the asset was updated on purpose`);
  }
}

/**
 * Refuse a data root that lies inside a git work tree where it is not ignored (so names and
 * phones could be committed). The target is resolved through symlinks first.
 */
export function assertNotInTrackedTree(target) {
  let dir = resolve(target);
  while (!existsSync(dir)) dir = dirname(dir);
  const real = join(realpathSync(dir), relative(dir, resolve(target)));
  const top = spawnSync('git', ['-C', realpathSync(dir), 'rev-parse', '--show-toplevel'], { encoding: 'utf8' });
  if (top.status !== 0) return; // not inside any work tree
  const probe = join(real, 'probe');
  const ignored = spawnSync('git', ['-C', top.stdout.trim(), 'check-ignore', '-q', probe], { encoding: 'utf8' });
  if (ignored.status !== 0) {
    throw new Error(`--out ${target} is inside a git work tree and is not ignored there; use a gitignored folder or a path outside any repository`);
  }
}

function paths(root) {
  const out = join(root, 'out');
  return {
    root,
    inDir: join(root, 'in'),
    cache: join(root, 'cache'),
    raw: join(root, 'raw'),
    work: join(root, 'work'),
    out,
    candidates: join(out, 'candidates'),
  };
}

const loadDepots = (file) => parseDepots(readFileSync(file, 'utf8'));

function doctor(p, values) {
  const problems = [];
  if (Number(process.versions.node.split('.')[0]) < 24) problems.push(`Node ${process.versions.node}: need 24 or newer`);
  const dv = spawnSync('duckdb', ['--version'], { encoding: 'utf8' });
  if (dv.error || dv.status !== 0) problems.push('duckdb CLI not found (winget install DuckDB.cli)');
  else {
    console.log(`duckdb ${dv.stdout.trim()}`);
    try {
      runDuckdb('INSTALL httpfs; INSTALL spatial;');
    } catch (e) {
      problems.push(`duckdb cannot install httpfs/spatial: ${e.message}`);
    }
  }
  try {
    ensure(p.root);
    const fs = statfsSync(p.root);
    const freeGb = (fs.bavail * fs.bsize) / 1e9;
    console.log(`free disk: ${freeGb.toFixed(1)} GB`);
    if (freeGb < 5) problems.push(`only ${freeGb.toFixed(1)} GB free, need about 5 GB`);
  } catch (e) {
    problems.push(`cannot check disk: ${e.message}`);
  }
  const regions = values.regions ?? join(p.cache, 'regions.json');
  try {
    const asset = JSON.parse(readFileSync(regions, 'utf8'));
    if (!Array.isArray(asset.adm3) || !Array.isArray(asset.adm4)) throw new Error('no adm3/adm4 lists');
    const pinned = readFileSync(new URL('./data/regions.sha256', import.meta.url), 'utf8')
      .split('\n').find((l) => l.trim() && !l.startsWith('#'))?.trim().split(/\s+/)[0];
    if (pinned && pinned !== sha256(regions)) console.log('warning: regions.json sha256 differs from data/regions.sha256');
  } catch (e) {
    problems.push(`regions file ${regions}: ${e.message}`);
  }
  const depots = values.depots ?? join(p.inDir, 'depots.csv');
  try {
    const missing = missingDepotColumns(parseCsv(readFileSync(depots, 'utf8')).headers);
    if (missing.length) problems.push(`depots file lacks columns: ${missing.join(', ')}`);
    else console.log('depots file ok; delete it after the run (the export carries bank accounts)');
  } catch (e) {
    problems.push(`depots file ${depots}: ${e.message}`);
  }
  for (const pr of problems) console.log(`problem: ${pr}`);
  return problems.length ? 1 : 0;
}

async function extract(p, values) {
  ensure(p.raw);
  ensure(p.cache);
  const sources = list(values.sources);
  const depotsFile = values.depots ?? join(p.inDir, 'depots.csv');
  const bbox = values.bbox ? parseBbox(values.bbox) : bboxFromDepots(loadDepots(depotsFile), 15);
  if (!bbox) throw new Error('no --bbox and no placeable depot to derive one from');
  const manifest = { queriedAt: new Date().toISOString(), bbox, sources: {} };
  const timed = async (name, fn) => {
    const t0 = Date.now();
    const file = await fn();
    manifest.sources[name] = { ...manifest.sources[name], bytes: statSync(file).size, seconds: Math.round((Date.now() - t0) / 1000) };
    console.log(`extract ${name}: ${manifest.sources[name].bytes} bytes in ${manifest.sources[name].seconds} s`);
  };
  if (sources.includes('overture')) {
    let release = values.release;
    if (!release) {
      release = await fetchLatestRelease();
    }
    validateRelease(release);
    manifest.sources.overture = { release };
    await timed('overture', () => {
      const cols = runDuckdb(`.mode list\n.headers off\n${schemaSql(release)}`).split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      const field = categoryField(cols);
      manifest.sources.overture.categoryField = field;
      const outFile = join(p.raw, 'overture.ndjson');
      runDuckdb(overtureSql({ release, bbox, field, outFile }));
      return outFile;
    });
  }
  if (sources.includes('osm')) {
    const outFile = join(p.raw, 'osm.ndjson');
    await timed('osm', async () => {
      if (values.osm === 'overpass') {
        const rows = await fetchOverpass(buildQueries(bbox, compileRules()), { userAgent: USER_AGENT });
        writeFileSync(outFile, rows.map((r) => JSON.stringify(r)).join('\n'));
      } else {
        const pbf = join(p.cache, 'java-latest.osm.pbf');
        await downloadIfStale(PBF_URL, pbf);
        runDuckdb(osmPbfSql({ pbf, bbox, outFile }));
        // Keep only the tags the tool reads before anything else touches the file.
        const rows = (await readNdjson(outFile)).map(sanitizeOsmRow);
        writeFileSync(outFile, rows.map((r) => JSON.stringify(r)).join('\n'));
      }
      return outFile;
    });
  }
  if (sources.includes('fsq')) {
    if (!values.fsq) throw new Error('--sources fsq needs --fsq <folder of the parquet files you downloaded>');
    await timed('fsq', () => {
      const outFile = join(p.raw, 'fsq.ndjson');
      runDuckdb(fsqSql({ dir: values.fsq, bbox, outFile }));
      return outFile;
    });
  }
  const regions = values.regions ?? join(p.cache, 'regions.json');
  if (existsSync(regions)) manifest.regionsSha256 = sha256(regions);
  writeFileSync(join(p.raw, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  return 0;
}

async function build(p, values) {
  const depotsFile = values.depots ?? join(p.inDir, 'depots.csv');
  const regionsFile = values.regions ?? join(p.cache, 'regions.json');
  checkRegionsHash(regionsFile, values['allow-regions-mismatch']);
  const rawOf = async (name) => (existsSync(join(p.raw, name)) ? readNdjson(join(p.raw, name)) : []);
  const manifestFile = join(p.raw, 'manifest.json');
  const manifest = existsSync(manifestFile) ? JSON.parse(readFileSync(manifestFile, 'utf8')) : {};
  const result = runPipeline({
    overture: await rawOf('overture.ndjson'),
    osm: await rawOf('osm.ndjson'),
    fsq: await rawOf('fsq.ndjson'),
    regions: JSON.parse(readFileSync(regionsFile, 'utf8')),
    depots: loadDepots(depotsFile),
    runDate: jakartaDate(),
    bbox: values.bbox ? parseBbox(values.bbox) : (manifest.bbox ?? null),
    release: manifest.sources?.overture?.release,
    minConfidence: num('min-confidence', values['min-confidence'], { min: 0, max: 1 }),
    minCategoryConfidence: num('min-category-confidence', values['min-category-confidence'], { min: 0, max: 1 }),
    maxRows: num('max-rows', values['max-rows'], { min: 1, max: 500 }),
    parts: num('parts', values.parts, { min: 1, max: 20 }),
    excludeSources: list(values['exclude-sources']),
    includeDatasets: list(values['include-datasets']),
  });

  ensure(p.work);
  ensure(p.candidates);
  writeFileSync(join(p.work, 'businesses.ndjson'), result.businesses.map((b) => JSON.stringify(b)).join('\n'));
  // Every file goes under a temp name first, then is renamed: no partial candidate file is left behind.
  const staged = result.files.map((f) => {
    const tmp = join(p.candidates, `.tmp-${f.name}`);
    writeFileSync(tmp, f.csv);
    return { tmp, final: join(p.candidates, f.name), name: f.name };
  });
  const keep = new Set(staged.map((s) => s.name));
  for (const old of readdirSync(p.candidates)) {
    if (old.endsWith('.csv') && !old.startsWith('.tmp-') && !keep.has(old)) unlinkSync(join(p.candidates, old));
  }
  for (const s of staged) renameSync(s.tmp, s.final);
  writeFileSync(join(p.out, 'unmapped-categories.csv'), result.unmappedCsv);
  const gitSha = spawnSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: REPO, encoding: 'utf8' }).stdout?.trim() ?? '';
  const report = { ...result.report, versions: { tool: gitSha, node: process.versions.node }, sources: manifest.sources ?? {} };
  writeFileSync(join(p.out, 'run-report.json'), `${JSON.stringify(report, null, 2)}\n`);

  const r = result.report;
  console.log(`rows in: ${JSON.stringify(r.rowsIn)}`);
  console.log(`dropped: ${JSON.stringify(r.dropped)}; landlineOrInvalid ${r.landlineOrInvalid}; dedupe merged ${r.dedupe.merged}`);
  console.log(`businesses in working set: ${r.businesses}`);
  for (const [name, n] of Object.entries(r.candidateFiles)) console.log(`wrote candidates/${name}: ${n} rows`);
  console.log('Delete the depots file now: the HQ export carries bank accounts.');
  return 0;
}

/** Write files under a temp name first, then rename: no half-written output is left behind. */
function writeAtomic(file, data) {
  const tmp = `${file}.part`;
  writeFileSync(tmp, data);
  renameSync(tmp, file);
}

/** What aggregate and excel both read: the build output, the regions asset and the depots. */
async function loadWorking(p, values) {
  const businessesFile = join(p.work, 'businesses.ndjson');
  if (!existsSync(businessesFile)) throw new Error('no work/businesses.ndjson: run build first');
  const manifestFile = join(p.raw, 'manifest.json');
  const manifest = existsSync(manifestFile) ? JSON.parse(readFileSync(manifestFile, 'utf8')) : {};
  return {
    businesses: await readNdjson(businessesFile),
    regions: JSON.parse(readFileSync(values.regions ?? join(p.cache, 'regions.json'), 'utf8')),
    depots: loadDepots(values.depots ?? join(p.inDir, 'depots.csv')),
    release: manifest.sources?.overture?.release ?? '',
    bbox: values.bbox ? parseBbox(values.bbox) : (manifest.bbox ?? null),
    runDate: jakartaDate(),
    generatedAt: new Date().toISOString(),
  };
}

async function aggregateCmd(p, values) {
  const input = await loadWorking(p, values);
  const { csv, meta, rows } = aggregate(input);
  ensure(p.out);
  writeAtomic(join(p.out, 'market-aggregates.csv'), csv);
  writeAtomic(join(p.out, 'market-aggregates.meta.json'), `${JSON.stringify(meta, null, 2)}
`);
  console.log(`wrote market-aggregates.csv: ${rows.length} rows; ${JSON.stringify(meta.rowCounts)}`);
  return 0;
}

async function excelCmd(p, values) {
  const input = await loadWorking(p, values);
  const noProspects = values['no-prospects'];
  const wb = buildWorkbook({
    ...input,
    noProspects,
    minCategoryConfidence: num('min-category-confidence', values['min-category-confidence'], { min: 0, max: 1 }),
    maxRows: num('max-rows', values['max-rows'], { min: 1, max: 500 }),
    parts: num('parts', values.parts, { min: 1, max: 20 }),
  });
  ensure(p.out);
  const name = `prototipe-area-${input.runDate}${noProspects ? '-tanpa-prospek' : ''}.xlsx`;
  const tmp = join(p.out, `${name}.part`);
  await wb.xlsx.writeFile(tmp);
  renameSync(tmp, join(p.out, name));
  console.log(`wrote ${name}${noProspects ? ' (sheet 02 has headers only, safe to share)' : ' (names and phones inside: local use only)'}`);
  return 0;
}

export async function main(argv) {
  const { positionals, values } = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true });
  const [command] = positionals;
  const root = assertSafeOut(REPO, values.out ?? '.area-data');
  assertNotInTrackedTree(root);
  const p = paths(root);
  if (command === 'doctor') return doctor(p, values);
  if (command === 'extract') return extract(p, values);
  if (command === 'build') return build(p, values);
  if (command === 'aggregate') return aggregateCmd(p, values);
  if (command === 'excel') return excelCmd(p, values);
  if (command === 'all') {
    for (const step of [extract, build, aggregateCmd, excelCmd]) {
      const code = await step(p, values);
      if (code) return code;
    }
    return 0;
  }
  console.error('usage: npm run area -- <doctor|extract|build|aggregate|excel|all> [options]  (see scripts/area/README.md)');
  return 2;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (err) => {
      console.error(`error: ${err.message}`);
      process.exit(1);
    },
  );
}
