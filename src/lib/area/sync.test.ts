import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { AGGREGATE_COLUMNS as SCRIPT_COLUMNS } from '../../../scripts/area/aggregate.mjs';
import { ATTRIBUTION } from '../../../scripts/area/normalize.mjs';
import { CATEGORIES } from './categories';
import { ATTRIBUTION_FAMILIES, AGGREGATE_COLUMNS } from './pii-guard';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));

describe('the AI web copies of the AREA-T contract', () => {
  it('has the categories of scripts/area/data/categories.json: ids, labels, kinds', () => {
    const json = JSON.parse(readFileSync(`${ROOT}scripts/area/data/categories.json`, 'utf8')) as { id: string; label: string; kind: string }[];
    expect(CATEGORIES.map((c) => ({ id: c.id, label: c.label, kind: c.kind }))).toEqual(json.map((c) => ({ id: c.id, label: c.label, kind: c.kind })));
  });

  it('has the aggregate columns of scripts/area/aggregate.mjs, in order', () => {
    expect([...AGGREGATE_COLUMNS]).toEqual(SCRIPT_COLUMNS);
  });

  it('knows the four attribution lines the tool writes, and only those', () => {
    const lines = [ATTRIBUTION.overture('2026-11-18.0', '2026-11-27'), ATTRIBUTION.overture('2026-11-18.0-alpha.1', '2026-12-01'), ATTRIBUTION.foursquare, ATTRIBUTION.osm, ATTRIBUTION.bps];
    for (const line of lines) expect(ATTRIBUTION_FAMILIES.some((re) => re.test(line)), line).toBe(true);
    expect(ATTRIBUTION_FAMILIES).toHaveLength(4);
    expect(ATTRIBUTION_FAMILIES.some((re) => re.test(`${ATTRIBUTION.bps} Call 0811 1111 111`))).toBe(false);
    expect(ATTRIBUTION_FAMILIES.some((re) => re.test('Data from a friend'))).toBe(false);
  });
});

describe('the fixtures and the ignore file', () => {
  it('has no real-looking phone number in the AREA-4 fixtures or tests', () => {
    const files = readdirSync(fileURLToPath(new URL('.', import.meta.url)))
      .filter((f) => !f.endsWith('pii-guard.test.ts') && !f.endsWith('sync.test.ts') && !f.endsWith('control.test.ts'))
      .map((f) => readFileSync(fileURLToPath(new URL(f, import.meta.url)), 'utf8'));
    for (const text of files) {
      for (const m of text.matchAll(/\+62\s?\d|(?<![\d.])08\d{9}/g)) throw new Error(`a phone-like number in an AREA-4 file: ${m[0]}`);
    }
  });

  it('keeps the area data folder out of git', () => {
    expect(readFileSync(`${ROOT}.gitignore`, 'utf8')).toContain('/.area-data/');
  });
});
