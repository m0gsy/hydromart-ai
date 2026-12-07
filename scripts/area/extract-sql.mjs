// DuckDB SQL strings for the extract (spec 2). Every value that reaches SQL is validated here.
// Columns are listed by name: never `SELECT *`, never a review or rating column.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { OSM_FAMILIES } from './normalize.mjs';

const RELEASE = /^\d{4}-\d{2}-\d{2}\.\d+$/;

export function validateRelease(release) {
  if (!RELEASE.test(String(release))) throw new Error(`invalid Overture release id: ${release}`);
  return String(release);
}

/** @param {{west:number,south:number,east:number,north:number}} bbox */
export function validateBbox(bbox) {
  const { west, south, east, north } = bbox ?? {};
  const ok = [west, south, east, north].every((v) => typeof v === 'number' && Number.isFinite(v));
  if (!ok || west >= east || south >= north || west < -180 || east > 180 || south < -90 || north > 90) {
    throw new Error('invalid bbox: need west,south,east,north as numbers with west<east and south<north');
  }
  return bbox;
}

/** "w,s,e,n" from the command line. */
export function parseBbox(text) {
  const [west, south, east, north] = String(text).split(',').map((x) => (x.trim() === '' ? Number.NaN : Number(x)));
  return validateBbox({ west, south, east, north });
}

/** A path or file name that goes inside single quotes in SQL. Forward slashes, no quote, no line break. */
export function sqlPath(p) {
  const s = String(p).replaceAll('\\', '/');
  if (/['\r\n;]/.test(s)) throw new Error(`unsafe path for SQL: ${p}`);
  return s;
}

const PRELUDE = "INSTALL httpfs; INSTALL spatial; LOAD httpfs; LOAD spatial;\nSET s3_region='us-west-2';\n";
const overtureGlob = (release) => `s3://overturemaps-us-west-2/release/${validateRelease(release)}/theme=places/type=place/*`;

/** Lists the top-level columns of the release, to pick taxonomy or categories (fails loudly if one is missing). */
export function schemaSql(release) {
  return `${PRELUDE}SELECT DISTINCT name FROM parquet_schema('${overtureGlob(release)}');`;
}

export const REQUIRED_OVERTURE_COLUMNS = ['names', 'confidence', 'phones', 'addresses', 'sources', 'operating_status', 'bbox'];

/** @param {string[]} columns top-level column names from schemaSql @returns {'taxonomy'|'categories'} */
export function categoryField(columns) {
  const missing = REQUIRED_OVERTURE_COLUMNS.filter((c) => !columns.includes(c));
  if (missing.length) throw new Error(`Overture release lacks columns: ${missing.join(', ')}`);
  if (columns.includes('taxonomy')) return 'taxonomy';
  if (columns.includes('categories')) return 'categories';
  throw new Error('Overture release has neither taxonomy nor categories');
}

export function overtureSql({ release, bbox, field, outFile }) {
  const b = validateBbox(bbox);
  if (field !== 'taxonomy' && field !== 'categories') throw new Error('invalid category field');
  return `${PRELUDE}COPY (
  SELECT id, names.primary AS name, ${field}.primary AS category, confidence, phones, addresses,
         operating_status, sources, bbox.xmin AS lng, bbox.ymin AS lat
  FROM read_parquet('${overtureGlob(release)}', hive_partitioning=1)
  WHERE bbox.xmin BETWEEN ${b.west} AND ${b.east} AND bbox.ymin BETWEEN ${b.south} AND ${b.north}
) TO '${sqlPath(outFile)}' (FORMAT JSON);`;
}

const FAMILY_LIKE = OSM_FAMILIES.map((f) => `other_tags LIKE '%"${f}"=>%'`).join(' OR ');
const POLY_FAMILIES = ['amenity', 'shop', 'leisure', 'tourism', 'building', 'office', 'craft'];

/** Points and areas of the Geofabrik PBF through the GDAL OSM driver; areas use their centroid. */
export function osmPbfSql({ pbf, bbox, outFile }) {
  const b = validateBbox(bbox);
  const file = sqlPath(pbf);
  // GDAL's default osmconf.ini, shipped in data/: the DuckDB spatial build does not embed it ("Could not parse
  // configuration file for OSM import" on the first real run, 8 Dec 2026).
  const conf = sqlPath(fileURLToPath(new URL('./data/osmconf.ini', import.meta.url)));
  const inside = (x, y) => `${x} BETWEEN ${b.west} AND ${b.east} AND ${y} BETWEEN ${b.south} AND ${b.north}`;
  return `INSTALL spatial; LOAD spatial;
COPY (
  SELECT 'node/' || osm_id AS id, name, other_tags, ST_Y(geom) AS lat, ST_X(geom) AS lng,
         ${POLY_FAMILIES.map((f) => `NULL::VARCHAR AS ${f}`).join(', ')}
  FROM ST_Read('${file}', layer='points', open_options=['CONFIG_FILE=${conf}'])
  WHERE name IS NOT NULL AND (${FAMILY_LIKE}) AND ${inside('ST_X(geom)', 'ST_Y(geom)')}
  UNION ALL
  SELECT CASE WHEN osm_way_id IS NOT NULL THEN 'way/' || osm_way_id ELSE 'relation/' || osm_id END AS id,
         name, other_tags, ST_Y(ST_Centroid(geom)) AS lat, ST_X(ST_Centroid(geom)) AS lng,
         ${POLY_FAMILIES.join(', ')}
  FROM ST_Read('${file}', layer='multipolygons', open_options=['CONFIG_FILE=${conf}'])
  WHERE name IS NOT NULL AND (${POLY_FAMILIES.map((f) => `${f} IS NOT NULL`).join(' OR ')})
    AND ${inside('ST_X(ST_Centroid(geom))', 'ST_Y(ST_Centroid(geom))')}
) TO '${sqlPath(outFile)}' (FORMAT JSON);`;
}

/** Foursquare OS Places parquet files the owner downloaded (optional, spec 2.3). */
export function fsqSql({ dir, bbox, outFile }) {
  const b = validateBbox(bbox);
  return `INSTALL spatial; LOAD spatial;
COPY (
  SELECT fsq_place_id, name, latitude, longitude, address, locality, postcode, tel,
         fsq_category_labels, date_refreshed, date_closed
  FROM read_parquet('${sqlPath(dir)}/*.parquet')
  WHERE date_closed IS NULL AND longitude BETWEEN ${b.west} AND ${b.east} AND latitude BETWEEN ${b.south} AND ${b.north}
) TO '${sqlPath(outFile)}' (FORMAT JSON);`;
}

/** Run a SQL script through the DuckDB CLI on stdin (no shell, no native module). */
export function runDuckdb(sql) {
  // DuckDB 2.x switches to a compact "agent mode" output when it sees AI_AGENT or CLAUDECODE; the schema probe
  // parses plain `.mode list` lines, so those two never reach the child.
  const env = { ...process.env };
  delete env.AI_AGENT;
  delete env.CLAUDECODE;
  const r = spawnSync('duckdb', [], { input: sql, encoding: 'utf8', env, maxBuffer: 64 * 1024 * 1024 });
  if (r.error) throw new Error(`duckdb could not start: ${r.error.message}`);
  if (r.status !== 0) throw new Error(`duckdb failed: ${(r.stderr || r.stdout || '').slice(0, 500)}`);
  return r.stdout;
}
