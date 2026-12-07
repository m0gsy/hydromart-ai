import { describe, expect, it } from 'vitest';

import { parseMarketFiles, MAX_ROWS } from './market-file';
import { parseCsv } from './csv';
import { edited, goodPair, setCell, toText } from './test-fixture';

const pair = goodPair();
const run = (csv: string, meta: unknown = pair.meta, laporan: unknown = null) =>
  parseMarketFiles({ csv, meta: JSON.stringify(meta), laporan: laporan === null ? null : JSON.stringify(laporan) });
const refused = (r: ReturnType<typeof run>) => {
  if (r.ok) throw new Error('expected a refusal');
  return r.fail;
};
const rows = parseCsv(pair.csv).rows;
const at = (pred: (r: string[]) => boolean) => rows.findIndex(pred);
const kecAll = at((r) => r[0] === 'kecamatan' && r[4] === 'all');
const kecKos = at((r) => r[0] === 'kecamatan' && r[4] === 'kos');
const cellAll = at((r) => r[0] === 'cell1km' && r[4] === 'all');

describe('the market file, happy path', () => {
  it('reads what the merged aggregate() writes', () => {
    const r = run(pair.csv);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data.rowCount).toBe(67);
    expect(r.data.rows).toHaveLength(67);
    expect(r.data.period).toBe('2026-11');
    expect(r.data.runDate).toBe('2026-11-27');
    expect(r.data.release).toBe('2026-11-18.0');
    expect(r.data.generatedAt.toISOString()).toBe('2026-11-27T10:00:00.000Z');
    expect(r.data.counts).toEqual({ businesses: 17, kecamatan: 2, kelurahan: 3, cell1km: 14, csvRows: 67 });
    expect(r.data.bbox).toEqual([106, -7, 107, -6]);
    expect(r.data.attributions).toHaveLength(4);
    expect(r.data.thirdPartyCostIdr).toBe(0);
    expect(r.data.runReport).toBeNull();
    const first = r.data.rows[0];
    expect(first).toMatchObject({ level: 'KECAMATAN', code: '3171010', category: 'all', businesses: 13, withPhone: 9, pctWithPhone: '0.6923' });
    expect(first?.bySource).toEqual({ foursquare_os: 1, osm: 5, overture: 7 });
  });

  it('keeps the run report as its whitelist and drops candidateFiles', () => {
    const r = run(pair.csv, pair.meta, pair.report);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data.runReport).toMatchObject({ command: 'build', businesses: 17 });
    expect(r.data.runReport).not.toHaveProperty('candidateFiles');
  });

  it('accepts a CSV without the BOM, with plain line feeds, and a meta file with a BOM', () => {
    const plain = pair.csv.replace(/^﻿/, '').replaceAll('\r\n', '\n');
    expect(parseMarketFiles({ csv: plain, meta: `﻿${JSON.stringify(pair.meta)}`, laporan: null }).ok).toBe(true);
  });

  it('accepts the bbox as an array, or none', () => {
    expect(run(pair.csv, { ...pair.meta, bbox: [106, -7, 107, -6] }).ok).toBe(true);
    expect(run(pair.csv, { ...pair.meta, bbox: null }).ok).toBe(true);
  });
});

describe('the market file, refusals (first failure wins, nothing is stored)', () => {
  it('BAD_HEADER for a column that is not on the contract', () => {
    const csv = edited(pair.csv, (_r, h) => {
      h[12] = 'stamp';
    });
    expect(refused(run(csv))).toEqual({ error: 'BAD_HEADER' });
  });

  it('BAD_VALUE for a count that is not an integer, with the line and the column', () => {
    expect(refused(run(setCell(pair.csv, kecAll, 'businesses', 'abc')))).toEqual({ error: 'BAD_VALUE', n: kecAll + 2, kolom: 'businesses', alasan: 'INT' });
  });

  it('BAD_VALUE for a level, a code, a category and a depot code that are wrong', () => {
    expect(refused(run(setCell(pair.csv, 0, 'level', 'provinsi')))).toMatchObject({ error: 'BAD_VALUE', kolom: 'level', alasan: 'LEVEL' });
    expect(refused(run(setCell(pair.csv, 0, 'code', '317101')))).toMatchObject({ error: 'BAD_VALUE', kolom: 'code', alasan: 'CODE' });
    expect(refused(run(setCell(pair.csv, kecKos, 'category', 'toko')))).toMatchObject({ error: 'BAD_VALUE', kolom: 'category', alasan: 'CATEGORY' });
    expect(refused(run(setCell(pair.csv, 0, 'servedByDepot', '-x')))).toMatchObject({ error: 'BAD_VALUE', kolom: 'servedByDepot', alasan: 'DEPOT' });
    expect(refused(run(setCell(pair.csv, 0, 'servedByDepot', 'BKS/Puri')))).toMatchObject({ error: 'BAD_VALUE', kolom: 'servedByDepot', alasan: 'DEPOT' });
    expect(refused(run(setCell(pair.csv, 0, 'servedByDepot', 'A'.repeat(31))))).toMatchObject({ error: 'BAD_VALUE', kolom: 'servedByDepot', alasan: 'DEPOT' });
  });

  it('takes an HD depot code with spaces inside, up to 30 characters, exactly as HD stores it', () => {
    const r = run(setCell(pair.csv, 0, 'servedByDepot', 'BKS-Puri Gading'));
    expect(r.ok && r.data.rows[0]?.servedByDepot).toBe('BKS-Puri Gading');
    expect(run(setCell(pair.csv, 0, 'servedByDepot', 'A'.repeat(30))).ok).toBe(true);
  });

  it('BAD_VALUE for a withPhone above businesses and for a percentage that does not match', () => {
    expect(refused(run(setCell(pair.csv, kecAll, 'withPhone', '99')))).toMatchObject({ kolom: 'withPhone', alasan: 'INT' });
    expect(refused(run(setCell(pair.csv, kecAll, 'pctWithPhone', '0.1000')))).toMatchObject({ kolom: 'pctWithPhone', alasan: 'PCT' });
    expect(refused(run(setCell(pair.csv, kecAll, 'pctWithPhone', '70%')))).toMatchObject({ kolom: 'pctWithPhone', alasan: 'PCT' });
  });

  it('BAD_VALUE for an age that makes no sense', () => {
    expect(refused(run(setCell(pair.csv, kecAll, 'dataAgeDaysMax', '40000')))).toMatchObject({ kolom: 'dataAgeDaysMax', alasan: 'AGE' });
    expect(refused(run(setCell(pair.csv, kecAll, 'dataAgeDaysMedian', '500')))).toMatchObject({ kolom: 'dataAgeDaysMedian', alasan: 'AGE' });
  });

  it('BAD_VALUE for a bySource that is not JSON, names an unknown source or does not add up', () => {
    expect(refused(run(setCell(pair.csv, kecAll, 'bySource', 'osm')))).toMatchObject({ kolom: 'bySource', alasan: 'SOURCE' });
    expect(refused(run(setCell(pair.csv, kecAll, 'bySource', '{"google":13}')))).toMatchObject({ kolom: 'bySource', alasan: 'SOURCE' });
    expect(refused(run(setCell(pair.csv, kecAll, 'bySource', '{"osm":1}')))).toMatchObject({ kolom: 'bySource', alasan: 'SOURCE' });
  });

  it('BAD_VALUE when the release or the time differ from the other rows and the meta file', () => {
    expect(refused(run(setCell(pair.csv, 3, 'release', '2026-10-01.0')))).toMatchObject({ kolom: 'release', alasan: 'RELEASE' });
    expect(refused(run(setCell(pair.csv, 3, 'generatedAt', '2026-11-27T11:00:00.000Z')))).toMatchObject({ kolom: 'generatedAt', alasan: 'TIME' });
  });

  it('BAD_VALUE for a row with too few columns', () => {
    const csv = edited(pair.csv, (r) => {
      (r[4] as string[]).pop();
    });
    expect(refused(run(csv))).toMatchObject({ error: 'BAD_VALUE', n: 6, alasan: 'COLUMNS' });
  });

  it('DUP_KEY for the same area and category twice', () => {
    const csv = setCell(pair.csv, kecKos + 1, 'category', 'kos');
    expect(refused(run(csv))).toEqual({ error: 'DUP_KEY', n: kecKos + 3 });
  });

  it('KEL_NO_KEC for a kelurahan whose kecamatan is not in the file', () => {
    const csv = edited(pair.csv, (r) => {
      const keep = r.filter((x) => !(x[0] === 'kecamatan' && x[1] === (r[0] as string[])[1]));
      r.splice(0, r.length, ...keep);
    });
    expect(refused(run(csv)).error).toBe('KEL_NO_KEC');
  });

  it('SUM_MISMATCH when the categories do not add up to the all row', () => {
    const csv = edited(pair.csv, (r) => {
      r.splice(kecKos, 1);
    });
    expect(refused(run(csv))).toEqual({ error: 'SUM_MISMATCH', level: 'kecamatan', kode: '3171010' });
  });

  it('META_MISMATCH for each count the meta file gets wrong', () => {
    const rc = pair.meta.rowCounts as Record<string, number>;
    const withCounts = (patch: Record<string, number>) => ({ ...pair.meta, rowCounts: { ...rc, ...patch } });
    expect(refused(run(pair.csv, withCounts({ csvRows: 68 })))).toEqual({ error: 'META_MISMATCH', hal: 'ROWS' });
    expect(refused(run(pair.csv, withCounts({ kecamatan: 3 })))).toEqual({ error: 'META_MISMATCH', hal: 'KECAMATAN' });
    expect(refused(run(pair.csv, withCounts({ kelurahan: 9 })))).toEqual({ error: 'META_MISMATCH', hal: 'KELURAHAN' });
    expect(refused(run(pair.csv, withCounts({ cell1km: 1 })))).toEqual({ error: 'META_MISMATCH', hal: 'CELLS' });
    expect(refused(run(pair.csv, withCounts({ businesses: 18 })))).toEqual({ error: 'META_MISMATCH', hal: 'BUSINESSES' });
    expect(refused(run(pair.csv, { ...pair.meta, columns: ['level'] }))).toEqual({ error: 'META_MISMATCH', hal: 'COLUMNS' });
  });

  it('META_MISMATCH when the cells and the kecamatan disagree on the number of businesses', () => {
    const csv = edited(pair.csv, (r) => {
      // One cell of one business less everywhere it counts: the cell `all` row and its category row stay in step.
      const cell = r[cellAll] as string[];
      const part = r.find((x) => x[0] === 'cell1km' && x[1] === cell[1] && x[4] !== 'all') as string[];
      for (const row of [cell, part]) {
        row[5] = String(Number(row[5]) + 1);
        row[10] = '{"osm":' + row[5] + '}';
        row[7] = (Number(row[6]) / Number(row[5])).toFixed(4);
      }
    });
    expect(refused(run(csv))).toEqual({ error: 'META_MISMATCH', hal: 'BUSINESSES' });
  });

  it('BAD_META for a meta file that is not JSON, lacks a count or has a bad date', () => {
    expect(refused(parseMarketFiles({ csv: pair.csv, meta: '{not json', laporan: null }))).toEqual({ error: 'BAD_META' });
    expect(refused(parseMarketFiles({ csv: pair.csv, meta: pair.csv, laporan: null }))).toEqual({ error: 'BAD_META' });
    expect(refused(run(pair.csv, { ...pair.meta, rowCounts: undefined }))).toEqual({ error: 'BAD_META' });
    expect(refused(run(pair.csv, { ...pair.meta, runDate: '27-11-2026' }))).toEqual({ error: 'BAD_META' });
    expect(refused(run(pair.csv, { ...pair.meta, attributions: ['Data from somewhere'] }))).toEqual({ error: 'BAD_META' });
    expect(refused(run(pair.csv, { ...pair.meta, attributions: (pair.meta.attributions as string[]).slice(0, 3) }))).toEqual({ error: 'BAD_META' });
  });

  it('TOO_MANY_ROWS beyond 300,000 data rows, before anything else is read', () => {
    const header = (parseCsv(pair.csv).headers as string[]).join(',');
    const big = `${header}\n${'x\n'.repeat(MAX_ROWS + 1)}`;
    expect(refused(run(big))).toEqual({ error: 'TOO_MANY_ROWS' });
  });

  it('stores a third-party cost but does not refuse it', () => {
    const r = run(pair.csv, { ...pair.meta, thirdPartyCostIdr: 150000 });
    expect(r.ok && r.data.thirdPartyCostIdr).toBe(150000);
  });

  it('refuses a run date that is not a calendar day', () => {
    expect(refused(run(pair.csv, { ...pair.meta, runDate: '2026-02-30' }))).toEqual({ error: 'BAD_META' });
    expect(run(pair.csv, { ...pair.meta, runDate: '2026-11-27' }).ok).toBe(true);
  });

  it('stores only the five counts of the meta file', () => {
    const r = run(pair.csv);
    expect(r.ok && Object.keys(r.data.counts).sort()).toEqual(['businesses', 'cell1km', 'csvRows', 'kecamatan', 'kelurahan']);
  });

  it('refuses a file with a header and no rows', () => {
    expect(refused(run(toText(parseCsv(pair.csv).headers, [])))).toEqual({ error: 'BAD_HEADER' });
  });
});
