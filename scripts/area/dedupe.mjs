// Dedupe across sources (spec 3.4): exact ids first, then fuzzy (75 m + name bigrams, or a shared
// phone within 300 m), union-find so chains merge, and never across two kinds of category.
import { haversineKm } from './geo.mjs';

const PRECEDENCE = { overture: 0, foursquare_os: 1, osm: 2 };
const CELL = 0.002; // about 220 m

function bigrams(s) {
  const out = new Map();
  for (let i = 0; i < s.length - 1; i += 1) {
    const g = s.slice(i, i + 2);
    out.set(g, (out.get(g) ?? 0) + 1);
  }
  return out;
}

/** Dice coefficient on character bigrams. */
export function dice(a, b) {
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) return 0;
  const A = bigrams(a);
  const B = bigrams(b);
  let hit = 0;
  for (const [g, n] of A) hit += Math.min(n, B.get(g) ?? 0);
  return (2 * hit) / (a.length - 1 + (b.length - 1));
}

function samePlace(a, b) {
  const km = haversineKm(a.lat, a.lng, b.lat, b.lng);
  if (km <= 0.075 && dice(a.nameKey, b.nameKey) >= 0.85) return true;
  return Boolean(a.phone) && a.phone === b.phone && km <= 0.3;
}

/** Group by the survivor's precedence: overture, foursquare_os, osm; ties keep input order. */
const ranked = (members) => [...members].sort((x, y) => PRECEDENCE[x.source] - PRECEDENCE[y.source] || x.order - y.order);

function mergeGroup(members) {
  const [survivor, ...others] = ranked(members);
  const giver = survivor.phone ? null : others.find((m) => m.phone);
  const contributors = giver ? [survivor, giver] : [survivor];
  const licenses = [...new Set(contributors.flatMap((m) => m.license.split(';')))];
  // A survivor with no category borrows the first mapped one, so a good OSM tag is not lost.
  const cat = survivor.kind !== 'unmapped' ? survivor : (others.find((m) => m.kind !== 'unmapped') ?? survivor);
  return {
    ...survivor,
    category: cat.category,
    kind: cat.kind,
    categoryConfidence: cat.categoryConfidence,
    categoryRule: cat.categoryRule,
    phone: survivor.phone || giver?.phone || '',
    license: licenses.join(';'),
    alsoIn: others.map((m) => `${m.source}:${m.sourceId}`).join('|'),
    mergedCount: members.length,
  };
}

/**
 * @param {object[]} records normalised and categorised records
 * @returns {{records: object[], merged: number, groupsOverSize5: number}}
 */
export function dedupe(records) {
  const all = records.map((r, order) => ({ ...r, order }));
  const parent = all.map((_, i) => i);
  const find = (i) => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]];
      i = parent[i];
    }
    return i;
  };
  // The kind of a group is the first mapped kind among its members; unmapped joins anything.
  const kindOf = all.map((r) => (r.kind === 'unmapped' ? null : r.kind));
  const union = (i, j) => {
    const a = find(i);
    const b = find(j);
    if (a === b) return;
    if (kindOf[a] && kindOf[b] && kindOf[a] !== kindOf[b]) return;
    parent[b] = a;
    kindOf[a] = kindOf[a] ?? kindOf[b];
  };

  // Exact: the same record id from one source, and an FSQ OS row that Overture already carries.
  const seen = new Map();
  const fsqInOverture = new Map();
  all.forEach((r, i) => {
    const key = `${r.source}:${r.sourceId}`;
    if (seen.has(key)) union(seen.get(key), i);
    else seen.set(key, i);
    for (const id of r.fsqIds ?? []) fsqInOverture.set(id, i);
  });
  all.forEach((r, i) => {
    if (r.source === 'foursquare_os' && fsqInOverture.has(r.sourceId)) union(fsqInOverture.get(r.sourceId), i);
  });

  // Fuzzy: block on a 0.002 degree grid and compare against the 8 neighbours.
  const blocks = new Map();
  all.forEach((r, i) => {
    const key = `${Math.floor(r.lat / CELL)}:${Math.floor(r.lng / CELL)}`;
    const list = blocks.get(key);
    if (list) list.push(i);
    else blocks.set(key, [i]);
  });
  all.forEach((r, i) => {
    const bi = Math.floor(r.lat / CELL);
    const bj = Math.floor(r.lng / CELL);
    for (let di = -1; di <= 1; di += 1) {
      for (let dj = -1; dj <= 1; dj += 1) {
        for (const j of blocks.get(`${bi + di}:${bj + dj}`) ?? []) {
          if (j > i && find(i) !== find(j) && samePlace(r, all[j])) union(i, j);
        }
      }
    }
  });

  const groups = new Map();
  all.forEach((r, i) => {
    const root = find(i);
    const list = groups.get(root);
    if (list) list.push(r);
    else groups.set(root, [r]);
  });
  const out = [...groups.values()].map(mergeGroup);
  out.sort((a, b) => a.order - b.order);
  return {
    records: out.map((r) => {
      const clean = { ...r };
      delete clean.order;
      delete clean.mergedCount;
      return clean;
    }),
    merged: records.length - out.length,
    groupsOverSize5: out.filter((r) => r.mergedCount > 5).length,
  };
}
