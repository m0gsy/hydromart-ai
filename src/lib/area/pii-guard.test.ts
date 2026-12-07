import { describe, expect, it } from 'vitest';

import { CANDIDATE_COLUMNS } from '../../../scripts/area/candidates.mjs';
import { parseCsv } from './csv';
import { parseMarketFiles } from './market-file';
import { cleanRunReport, guardHeader } from './pii-guard';
import { edited, goodPair, setCell } from './test-fixture';

const pair = goodPair();
const run = (csv: string, meta: unknown = pair.meta, laporan: unknown = null) =>
  parseMarketFiles({ csv, meta: JSON.stringify(meta), laporan: laporan === null ? null : JSON.stringify(laporan) });
const refused = (r: ReturnType<typeof run>) => {
  if (r.ok) throw new Error('expected a refusal');
  return r.fail;
};
const rows = parseCsv(pair.csv).rows;
const kec = rows.findIndex((r) => r[0] === 'kecamatan' && r[4] === 'all');
const cell = rows.findIndex((r) => r[0] === 'cell1km' && r[4] === 'all');
const kel = rows.findIndex((r) => r[0] === 'kelurahan' && r[4] === 'all');

describe('the PII guard: columns', () => {
  it('refuses the AREA-T candidate file header (names, phones, addresses, points) before anything else', () => {
    const header = CANDIDATE_COLUMNS.join(',');
    expect(guardHeader(CANDIDATE_COLUMNS as string[])).toEqual({ error: 'PII_COLUMN', kolom: 'address' });
    const csv = `${header}\r\nWarung Contoh,kos,Jl. Contoh 1,+628111111111,-6.2,106.8,3171010,,,JKT-01,1.2,osm,ODbL-1.0,x,y,2026-11-01,2026-11-27,0.9,\r\n`;
    expect(refused(run(csv))).toEqual({ error: 'PII_COLUMN', kolom: 'address' });
  });

  it('refuses an extra phone column even when the other thirteen are right', () => {
    const csv = edited(pair.csv, (r, h) => {
      h.push('phone');
      for (const row of r) row.push('x');
    });
    expect(refused(run(csv))).toEqual({ error: 'PII_COLUMN', kolom: 'phone' });
  });

  it('knows the thirteen contract columns, withPhone and pctWithPhone included, are not personal data', () => {
    expect(guardHeader(parseCsv(pair.csv).headers)).toBeNull();
  });

  it('answers a generic header error for a column that is wrong but not personal', () => {
    expect(guardHeader(['level', 'code', 'foo'])).toBeNull();
  });
});

describe('the PII guard: cells', () => {
  it('refuses a phone number in name, servedByDepot, bySource and release', () => {
    for (const column of ['name', 'servedByDepot', 'bySource', 'release']) {
      const r = refused(run(setCell(pair.csv, kec, column, '0811 1111 111')));
      expect(r, column).toEqual({ error: 'PII_VALUE', berkas: 'csv', n: kec + 2, kolom: column });
    }
  });

  it('refuses an international phone, a surel and a link', () => {
    expect(refused(run(setCell(pair.csv, kec, 'servedByDepot', '+62 811 1111 111'))).error).toBe('PII_VALUE');
    expect(refused(run(setCell(pair.csv, kec, 'servedByDepot', 'a@b.id'))).error).toBe('PII_VALUE');
    expect(refused(run(setCell(pair.csv, kec, 'servedByDepot', 'https://x.id'))).error).toBe('PII_VALUE');
    expect(refused(run(setCell(pair.csv, kec, 'servedByDepot', 'www.x.id'))).error).toBe('PII_VALUE');
    expect(refused(run(setCell(pair.csv, kec, 'name', 'Contoh www'))).error).toBe('PII_VALUE');
  });

  it('refuses a coordinate in name and in another column', () => {
    expect(refused(run(setCell(pair.csv, kec, 'name', '-6.175400')))).toMatchObject({ error: 'PII_VALUE', kolom: 'name' });
    expect(refused(run(setCell(pair.csv, kec, 'servedByDepot', '-6.175400')))).toMatchObject({ error: 'PII_VALUE', kolom: 'servedByDepot' });
    expect(refused(run(setCell(pair.csv, kec, 'pctWithPhone', '106.845612')))).toMatchObject({ error: 'PII_VALUE', kolom: 'pctWithPhone' });
  });

  it('refuses a ten-digit run in the code of a cell row, and one in a kelurahan name', () => {
    expect(refused(run(setCell(pair.csv, cell, 'code', '1234567890')))).toMatchObject({ error: 'PII_VALUE', kolom: 'code' });
    expect(refused(run(setCell(pair.csv, kel, 'name', 'Kelurahan 3171010001')))).toMatchObject({ error: 'PII_VALUE', kolom: 'name' });
  });

  it('refuses a phone number that passes for a kelurahan code', () => {
    expect(refused(run(setCell(pair.csv, kel, 'code', '0811111111')))).toMatchObject({ error: 'PII_VALUE', kolom: 'code' });
  });

  it('refuses a name on a cell row, and a name with a comma or a digit anywhere but a small number at its end', () => {
    expect(refused(run(setCell(pair.csv, cell, 'name', 'Kebon Jeruk')))).toMatchObject({ error: 'PII_VALUE', kolom: 'name' });
    expect(refused(run(setCell(pair.csv, kec, 'name', 'Jl. Contoh, No. 1')))).toMatchObject({ error: 'PII_VALUE', kolom: 'name' });
    expect(refused(run(setCell(pair.csv, kec, 'name', 'Toko 24 Jam')))).toMatchObject({ error: 'PII_VALUE', kolom: 'name' });
  });

  it('lets a BPS name end in a space and one or two digits ("Cibatok 2"), and nothing longer', () => {
    expect(run(setCell(pair.csv, kel, 'name', 'Cibatok 2')).ok).toBe(true);
    expect(run(setCell(pair.csv, kec, 'name', 'Cimanggu 12')).ok).toBe(true);
    for (const name of ['Cibatok 123', 'Cibatok2', 'Blok 1 2', '7']) {
      expect(refused(run(setCell(pair.csv, kel, 'name', name))), name).toMatchObject({ error: 'PII_VALUE', kolom: 'name' });
    }
    expect(refused(run(setCell(pair.csv, cell, 'name', 'Cibatok 2')))).toMatchObject({ error: 'PII_VALUE', kolom: 'name' });
  });

  it('never carries the offending value in the refusal', () => {
    const secrets = ['0811 1111 111', 'rahasia@contoh.id', 'https://rahasia.example'];
    for (const secret of secrets) {
      const r = refused(run(setCell(pair.csv, kec, 'servedByDepot', secret)));
      expect(JSON.stringify(r)).not.toContain(secret);
      expect(JSON.stringify(r)).not.toContain('0811');
    }
  });

  it('accepts BPS-style names, the ten-digit kelurahan code and a proportion like 0.4521', () => {
    let csv = setCell(pair.csv, kec, 'name', "Kecamatan Ma'ruf Utara/Selatan St. Jr.");
    csv = setCell(csv, kec, 'pctWithPhone', '0.6923');
    const r = run(csv);
    expect(r.ok).toBe(true);
    expect(pair.csv).toMatch(/3171010\d{3}/);
    const ten = rows.find((x) => x[0] === 'kelurahan');
    expect(ten?.[1]).toMatch(/^\d{10}$/);
    expect(run(pair.csv).ok).toBe(true);
    expect(pair.csv).toMatch(/\b0\.\d{4}\b/);
  });
});

describe('the PII guard: the meta file', () => {
  it('refuses a key it does not know, with the key as the column', () => {
    expect(refused(run(pair.csv, { ...pair.meta, owner: 'x' }))).toEqual({ error: 'PII_COLUMN', kolom: 'owner' });
    expect(refused(run(pair.csv, { ...pair.meta, candidateFiles: {} }))).toEqual({ error: 'PII_COLUMN', kolom: 'candidateFiles' });
  });

  it('refuses a bbox that is a single place', () => {
    expect(refused(run(pair.csv, { ...pair.meta, bbox: [106.8, -6.2, 106.8001, -6.1999] }))).toEqual({ error: 'PII_VALUE', berkas: 'meta', kolom: 'bbox' });
    expect(refused(run(pair.csv, { ...pair.meta, bbox: { west: 106.8, south: -6.3, east: 106.81, north: -6.1 } })).error).toBe('PII_VALUE');
  });

  it('refuses a bbox of the wrong shape', () => {
    expect(refused(run(pair.csv, { ...pair.meta, bbox: [1, 2, 3] })).error).toBe('BAD_META');
    expect(refused(run(pair.csv, { ...pair.meta, bbox: 'Jakarta' })).error).toBe('BAD_META');
  });

  it('refuses text in the paid services list that looks personal', () => {
    expect(refused(run(pair.csv, { ...pair.meta, paidServicesUsed: ['0811 1111 111'] }))).toMatchObject({ error: 'PII_VALUE', kolom: 'paidServicesUsed' });
  });
});

describe('the PII guard: hidden shapes', () => {
  it('refuses a rowCounts with a key of its own, whatever it holds', () => {
    const rc = { ...(pair.meta.rowCounts as object), x: { nama: 'Toko Contoh', hp: '62-811-1111-1111' } };
    expect(refused(run(pair.csv, { ...pair.meta, rowCounts: rc }))).toEqual({ error: 'PII_COLUMN', kolom: 'x' });
  });

  it('refuses a hyphenated phone in servedByDepot, release and a run-report string', () => {
    for (const v of ['62-811-1111-1111', '+62-811-1111-1111', '0811.1111.1111']) {
      expect(refused(run(setCell(pair.csv, kec, 'servedByDepot', v))).error, v).toBe('PII_VALUE');
    }
    expect(refused(run(setCell(pair.csv, kec, 'release', '62-811-1111-1111'))).error).toBe('PII_VALUE');
    expect(refused(run(pair.csv, pair.meta, { ...pair.report, command: '62-811-1111-1111' })).error).toBe('PII_VALUE');
    expect(refused(run(pair.csv, { ...pair.meta, release: '62-811-1111-1111' })).error).toBe('PII_VALUE');
  });

  it('still accepts a release like 2026-11-18.0 and a depot code with hyphens', () => {
    expect(run(setCell(pair.csv, kec, 'servedByDepot', 'JKT-01')).ok).toBe(true);
    expect(run(pair.csv).ok).toBe(true);
  });
});

describe('the PII guard: the run report', () => {
  it('drops every key off the whitelist without a word, candidateFiles first', () => {
    const r = cleanRunReport({ ...pair.report, extra: 'x', candidateFiles: { 'JKT-01-01.csv': 3 } });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(Object.keys(r.report)).not.toContain('candidateFiles');
    expect(Object.keys(r.report)).not.toContain('extra');
    expect(r.report).toHaveProperty('byCategory');
  });

  it('refuses a phone number inside a string, and deep or long structures', () => {
    expect(cleanRunReport({ command: '0811 1111 111' }).ok).toBe(false);
    expect(cleanRunReport({ versions: { tool: 'a', node: '24' }, sources: { a: { b: { c: { d: 1 } } } } }).ok).toBe(false);
    expect(cleanRunReport({ byCategory: Object.fromEntries(Array.from({ length: 201 }, (_, i) => [`k${i}`, 1])) }).ok).toBe(false);
    expect(refused(run(pair.csv, pair.meta, { ...pair.report, command: '0811 1111 111' }))).toEqual({ error: 'PII_VALUE', berkas: 'laporan', kolom: 'run-report' });
  });

  it('refuses a path or a free sentence, keeps the OSM attribution line and a byte count', () => {
    expect(cleanRunReport({ versions: { tool: 'C:/Users/someone/tool' } }).ok).toBe(false);
    expect(cleanRunReport({ attributions: pair.meta.attributions, sources: { pbf: { bytes: 1_234_567_890, seconds: 12 } } }).ok).toBe(true);
    expect(cleanRunReport({ businesses: 628111111111 }).ok).toBe(false);
  });
});
