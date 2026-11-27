// Category mapping (spec 3.3). The table lives in data/, so it grows by data, not by code.
// categories.json ids are the contract: hydromart's AREA-1 enum mirrors B2B_CATEGORY_IDS.
import { readFileSync } from 'node:fs';

const load = (f) => JSON.parse(readFileSync(new URL(`./data/${f}`, import.meta.url), 'utf8'));

export const CATEGORIES = load('categories.json');
export const B2B_CATEGORY_IDS = CATEGORIES.filter((c) => c.kind === 'b2b').map((c) => c.id);
const byId = new Map(CATEGORIES.map((c) => [c.id, c]));
export const categoryById = (id) => byId.get(id);

/** @typedef {{source:string, match:object, category:string, confidence:number}} Rule */

/** @param {Rule[]} [rules] */
export function compileRules(rules = load('category-map.json')) {
  return rules.map((r, index) => {
    if (!byId.has(r.category)) throw new Error(`category-map rule ${index}: unknown category ${r.category}`);
    return { ...r, index, re: r.match.nameRegex ? new RegExp(r.match.nameRegex, 'i') : null };
  });
}

const sourceKey = (source) => (source === 'foursquare_os' ? 'fsq' : source);

function matches(rule, rec) {
  if (rule.source !== 'any' && rule.source !== sourceKey(rec.source)) return false;
  const m = rule.match;
  if (rule.re) return rule.re.test(rec.name);
  if (m.tag) return m.in.some((v) => rec.rawCategories.includes(`${m.tag}=${v}`));
  if (m.primaryIn) return m.primaryIn.some((v) => rec.rawCategories.includes(v));
  if (m.labelPrefix) return rec.rawCategories.some((c) => c.startsWith(m.labelPrefix));
  return false;
}

const best = (hits) => hits.reduce((a, b) => (b.confidence > a.confidence ? b : a));

/**
 * Name rules (source "any") outrank source categories: "Pondok Pesantren X" tagged as a school is
 * a pesantren, a "Depot Air Isi Ulang" tagged as a shop is a competitor. Within a tier the
 * highest confidence wins, ties go to the earlier rule.
 */
export function categorize(rec, rules) {
  const hits = rules.filter((r) => matches(r, rec));
  const named = hits.filter((r) => r.re);
  const rule = hits.length ? best(named.length ? named : hits) : null;
  if (!rule) return { category: 'unmapped', kind: 'unmapped', categoryConfidence: 0, categoryRule: -1 };
  return {
    category: rule.category,
    kind: byId.get(rule.category).kind,
    categoryConfidence: rule.confidence,
    categoryRule: rule.index,
  };
}

/** The `unmapped-categories.csv` rows: source category value and its count, top 50. */
export function unmappedCounts(records, top = 50) {
  const counts = new Map();
  for (const r of records) {
    if (r.kind !== 'unmapped') continue;
    const values = r.rawCategories.length ? r.rawCategories : ['(none)'];
    for (const v of values) {
      const key = `${r.source}\u0000${v}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  return [...counts]
    .map(([key, count]) => {
      const [source, value] = key.split('\u0000');
      return { source, category: value, count };
    })
    .sort((a, b) => b.count - a.count || (a.category < b.category ? -1 : 1))
    .slice(0, top);
}
