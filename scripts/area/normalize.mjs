// Normalise (spec 3.2): one record shape for every source, or a named drop reason.
// Record: {source, sourceId, sourceDataset, license, sourceUpdated, name, nameKey, address,
//          phone, phoneRejected, lat, lng, rawCategories[], confidence, fsqIds[]}
import { readFileSync } from 'node:fs';
import { firstPhone } from './phone.mjs';

export const ALLOWED_LICENSES = ['CDLA-Permissive-2.0', 'Apache-2.0', 'CC0-1.0', 'ODbL-1.0'];
const canonicalLicense = (raw) => {
  const norm = String(raw ?? '').trim().replace(/\s+/g, '-').toLowerCase();
  return ALLOWED_LICENSES.find((l) => l.toLowerCase() === norm) ?? '';
};

const DATASET_LICENSE = new Map(
  Object.entries(JSON.parse(readFileSync(new URL('./data/source-licenses.json', import.meta.url), 'utf8'))).map(
    ([k, v]) => [k.toLowerCase(), v],
  ),
);

/** The attribution lines written into run-report.json per source actually used (spec section 1). */
export const ATTRIBUTION = {
  overture: (release, date) =>
    `Data from Overture Maps Foundation (overturemaps.org), release ${release}, accessed ${date}. Places data from Meta, Microsoft and others, available under CDLA Permissive 2.0.`,
  foursquare:
    'Data from Foursquare. Copyright 2024 Foursquare Labs, Inc. All rights reserved. Available under Apache 2.0. Foursquare data was transformed to the Overture schema.',
  osm: 'Contains information from OpenStreetMap, (c) OpenStreetMap contributors, ODbL 1.0, https://www.openstreetmap.org/copyright',
  // Region codes and names (kecamatan, kelurahan) come from the BPS boundaries on every run.
  bps: 'Contains data from Badan Pusat Statistik (BPS), via OCHA ROAP / HDX, CC BY-IGO',
};

/** Run date in Asia/Jakarta, YYYY-MM-DD (never toISOString). */
export const jakartaDate = (d = new Date()) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(d);

const dateOnly = (v) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : '');

export const cleanName = (raw) =>
  String(raw ?? '')
    .replace(/\p{Cc}/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const STOP = new Set(['toko', 'pt', 'cv', 'ud', 'cafe', 'kafe', 'warung', 'rumah', 'depot']);

/** For matching only: lower case, no diacritics, no punctuation, no stop words, tokens sorted. */
export function nameKey(name) {
  return name
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .split(' ')
    .filter((t) => t && !STOP.has(t))
    .sort()
    .join(' ');
}

const inBbox = (lat, lng, b) => !b || (lng >= b.west && lng <= b.east && lat >= b.south && lat <= b.north);
const round6 = (x) => Math.round(x * 1e6) / 1e6;
const join = (parts) => parts.map((p) => cleanName(p)).filter(Boolean).join(', ');

function finish(base, ctx) {
  const name = cleanName(base.name);
  if (!name) return { drop: 'noName' };
  const lat = Number(base.lat);
  const lng = Number(base.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || !inBbox(lat, lng, ctx.bbox)) return { drop: 'outOfBbox' };
  const { phone, rejected } = firstPhone(base.phones ?? []);
  const rest = { ...base };
  delete rest.phones;
  return {
    record: { fsqIds: [], confidence: null, ...rest, name, nameKey: nameKey(name), phone, phoneRejected: rejected, lat: round6(lat), lng: round6(lng) },
  };
}

/**
 * @param {object} row one NDJSON line of the Overture extract
 * @param {{bbox?:object, minConfidence:number, excludeDatasets:Set<string>}} ctx
 */
export function normalizeOverture(row, ctx) {
  const sources = row.sources?.length ? row.sources : [{}];
  const src = sources[0];
  const dataset = String(src.dataset ?? '');
  // Every merged source entry is judged: one excluded dataset or one unlicensed entry drops the row.
  if (sources.some((s) => ctx.excludeDatasets.has(String(s.dataset ?? '').toLowerCase()))) return { drop: 'excludedDataset' };
  if (row.operating_status != null && row.operating_status !== 'open') return { drop: 'closed' };
  if (!(Number(row.confidence) >= ctx.minConfidence)) return { drop: 'lowConfidence' };
  const licenses = sources.map((s) =>
    s.license ? canonicalLicense(s.license) : (DATASET_LICENSE.get(String(s.dataset ?? '').toLowerCase()) ?? ''),
  );
  if (licenses.some((l) => !l)) return { drop: 'unlicensed' };
  const license = [...new Set(licenses)].join(';');
  const a = row.addresses?.[0] ?? {};
  return finish(
    {
      source: 'overture',
      sourceId: String(row.id ?? ''),
      sourceDataset: dataset,
      license,
      sourceUpdated: dateOnly(src.update_time),
      name: row.name,
      address: join([a.freeform, a.locality, a.postcode]),
      phones: row.phones ?? [],
      lat: row.lat,
      lng: row.lng,
      rawCategories: row.category ? [String(row.category)] : [],
      confidence: Number(row.confidence),
      fsqIds: (row.sources ?? [])
        .filter((s) => String(s.dataset ?? '').toLowerCase() === 'foursquare' && s.record_id)
        .map((s) => String(s.record_id)),
    },
    ctx,
  );
}

/** GDAL `other_tags` text: "key"=>"value","key2"=>"value2" */
export function parseOtherTags(text) {
  const tags = {};
  for (const m of String(text ?? '').matchAll(/"((?:[^"\\]|\\.)*)"=>"((?:[^"\\]|\\.)*)"/g)) {
    tags[m[1].replace(/\\(.)/g, '$1')] = m[2].replace(/\\(.)/g, '$1');
  }
  return tags;
}

export const OSM_FAMILIES = ['amenity', 'shop', 'leisure', 'tourism', 'building', 'office', 'craft'];
const OSM_KEEP = new Set(['name', 'phone', 'contact:phone', 'contact:mobile', 'religion', ...OSM_FAMILIES]);

/** Only the tags the tool reads; operator, email and any person name never reach a file. */
export function filterOsmTags(tags) {
  return Object.fromEntries(Object.entries(tags).filter(([k]) => OSM_KEEP.has(k) || k.startsWith('addr:')));
}

/** A raw OSM row (Overpass or DuckDB ST_Read) reduced to {id, lat, lng, tags, timestamp}. */
export function sanitizeOsmRow(row) {
  const tags = { ...parseOtherTags(row.other_tags), ...(row.tags ?? {}) };
  for (const k of [...OSM_FAMILIES, 'name']) if (row[k]) tags[k] = row[k];
  return { id: row.id, lat: row.lat, lng: row.lng, tags: filterOsmTags(tags), timestamp: row.timestamp };
}

/**
 * @param {object} row {id:'node/1', lat, lng, tags?:object, other_tags?:string, amenity?.., timestamp?}
 * The row is either the Overpass shape (tags) or a DuckDB ST_Read row (other_tags + family columns).
 */
export function normalizeOsm(row, ctx) {
  const { tags } = sanitizeOsmRow(row);
  const phones = ['phone', 'contact:phone', 'contact:mobile'].flatMap((k) => (tags[k] ? String(tags[k]).split(/[;,]/) : []));
  return finish(
    {
      source: 'osm',
      sourceId: String(row.id ?? ''),
      sourceDataset: 'osm',
      license: 'ODbL-1.0',
      sourceUpdated: dateOnly(row.timestamp),
      name: tags.name,
      address: join([
        [tags['addr:street'], tags['addr:housenumber']].filter(Boolean).join(' '),
        tags['addr:suburb'],
        tags['addr:city'],
        tags['addr:postcode'],
      ]),
      phones,
      lat: row.lat,
      lng: row.lng,
      rawCategories: OSM_FAMILIES.filter((k) => tags[k]).map((k) => `${k}=${tags[k]}`),
    },
    ctx,
  );
}

/** @param {object} row Foursquare OS Places row (columns in extract-sql.mjs) */
export function normalizeFsq(row, ctx) {
  if (row.date_closed) return { drop: 'closed' };
  const labels = Array.isArray(row.fsq_category_labels) ? row.fsq_category_labels : [];
  return finish(
    {
      source: 'foursquare_os',
      sourceId: String(row.fsq_place_id ?? ''),
      sourceDataset: 'foursquare_os',
      license: 'Apache-2.0',
      sourceUpdated: dateOnly(row.date_refreshed),
      name: row.name,
      address: join([row.address, row.locality, row.postcode]),
      phones: row.tel ? [row.tel] : [],
      lat: row.latitude,
      lng: row.longitude,
      rawCategories: labels.map(String),
    },
    ctx,
  );
}
