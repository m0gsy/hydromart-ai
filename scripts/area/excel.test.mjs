import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { CANDIDATE_COLUMNS } from './candidates.mjs';
import { main } from './cli.mjs';
import { parseDepots } from './depots.mjs';
import { ASSUMPTION_NOTE, SHEETS, buildWorkbook } from './excel.mjs';
import { runPipeline } from './pipeline.mjs';

const FIX = fileURLToPath(new URL('./fixtures/', import.meta.url));
const read = (f) => readFileSync(join(FIX, f), 'utf8');
const nd = (f) => read(f).split('\n').filter(Boolean).map((l) => JSON.parse(l));
const regions = JSON.parse(read('regions.json'));
const depots = parseDepots(read('depots.csv'));
const { businesses } = runPipeline({
  overture: nd('overture.ndjson'), osm: nd('osm.ndjson'), fsq: nd('fsq.ndjson'), regions, depots,
  runDate: '2026-11-27', release: '2026-11-18.0',
});
const make = async (noProspects) => {
  const wb = buildWorkbook({
    businesses, depots, regions, runDate: '2026-11-27', generatedAt: 'x', release: '2026-11-18.0', noProspects,
  });
  const back = new ExcelJS.Workbook();
  await back.xlsx.load(await wb.xlsx.writeBuffer());
  return back;
};
const column1 = (ws) => {
  const out = [];
  ws.eachRow((r) => out.push(String(r.getCell(1).value)));
  return out.join('\n');
};

describe('excel prototype', () => {
  it('has the 10 sheets, in order, with the plan names', async () => {
    const wb = await make(false);
    expect(wb.worksheets.map((w) => w.name)).toEqual(SHEETS);
    expect(SHEETS.map((s) => s.slice(3))).toEqual([
      'Ringkasan depot', 'Prospek', 'Kunjungan', 'Tahap per PIC', 'Jangan hubungi',
      'Kecamatan', 'Kelurahan', 'Sel 1 km', 'Permintaan di luar area', 'Potensi dan asumsi',
    ]);
  });
  it('sheet 10 holds live formulas, shaded inputs and the assumption note', async () => {
    const wb = await make(false);
    const ws = wb.getWorksheet(SHEETS[9]);
    expect(ws.getCell('B2').fill.fgColor.argb).toBe('FFFFF2CC');
    expect(ws.getCell('C2').value).toBe(ASSUMPTION_NOTE);
    expect(ws.getCell('B5').fill.fgColor.argb).toBe('FFFFF2CC');
    expect(ws.getCell('D5').value).toBe(ASSUMPTION_NOTE);
    const calc = [];
    ws.eachRow((row) => {
      const v = row.getCell(4).value;
      if (v && typeof v === 'object' && 'formula' in v) calc.push(v.formula);
    });
    expect(calc.length).toBe(depots.length * 13);
    expect(calc[0]).toBe('C20*B5*$B$2*C5*4.33');
    expect(calc.every((f) => /^C\d+\*B\d+\*\$B\$2\*C\d+\*4\.33$/.test(f))).toBe(true);
    const s01 = wb.getWorksheet(SHEETS[0]);
    const last = s01.getRow(2).getCell(s01.getRow(2).cellCount).value;
    expect(last.formula).toContain('SUMIF');
  });
  it('sheet 02 is text-formatted on phone and code columns; sheets 02 and 06 carry the attribution', async () => {
    const wb = await make(false);
    const ws = wb.getWorksheet(SHEETS[1]);
    const head = ws.getRow(1).values.slice(1);
    expect(head.slice(0, CANDIDATE_COLUMNS.length)).toEqual(CANDIDATE_COLUMNS);
    expect(ws.rowCount).toBeGreaterThan(5);
    for (const k of ['phone', 'kecamatanCode', 'kelurahanCode', 'gridCell']) {
      expect(ws.getRow(2).getCell(head.indexOf(k) + 1).numFmt).toBe('@');
    }
    for (const sheet of [SHEETS[1], SHEETS[5]]) {
      expect(column1(wb.getWorksheet(sheet))).toContain('Overture Maps Foundation');
      expect(column1(wb.getWorksheet(sheet))).toContain('OpenStreetMap');
      expect(column1(wb.getWorksheet(sheet))).toContain('Badan Pusat Statistik (BPS), via OCHA ROAP / HDX, CC BY-IGO');
    }
  });
  it('--no-prospects leaves sheet 02 with headers only', async () => {
    const ws = (await make(true)).getWorksheet(SHEETS[1]);
    const rowsWithData = [];
    ws.eachRow((row, n) => {
      const first = String(row.getCell(1).value ?? '');
      if (n > 1 && first && !/^(Data from|Contains (information|data) from)/.test(first)) rowsWithData.push(n);
    });
    expect(rowsWithData).toEqual([]);
    let leaked = false;
    ws.eachRow((r) => r.eachCell((c) => {
      if (businesses.some((b) => b.name === c.value)) leaked = true;
    }));
    expect(leaked).toBe(false);
  });
});

describe('cli aggregate and excel', () => {
  it('write under the data root, with a separate file name for the variant without prospects', async () => {
    const root = mkdtempSync(join(tmpdir(), 'area-'));
    for (const d of ['in', 'cache', 'raw']) mkdirSync(join(root, d));
    copyFileSync(join(FIX, 'depots.csv'), join(root, 'in', 'depots.csv'));
    copyFileSync(join(FIX, 'regions.json'), join(root, 'cache', 'regions.json'));
    for (const f of ['overture', 'osm', 'fsq']) copyFileSync(join(FIX, `${f}.ndjson`), join(root, 'raw', `${f}.ndjson`));
    expect(await main(['build', '--out', root])).toBe(0);
    expect(await main(['aggregate', '--out', root])).toBe(0);
    expect(await main(['excel', '--out', root])).toBe(0);
    expect(await main(['excel', '--no-prospects', '--out', root])).toBe(0);
    const out = readdirSync(join(root, 'out')).sort();
    expect(out).toContain('market-aggregates.csv');
    expect(out).toContain('market-aggregates.meta.json');
    expect(out.filter((f) => f.endsWith('.xlsx')).length).toBe(2);
    expect(out.some((f) => f.endsWith('.part'))).toBe(false);
    expect(existsSync(join(root, 'out', 'run-report.json'))).toBe(true);
    const meta = JSON.parse(readFileSync(join(root, 'out', 'market-aggregates.meta.json'), 'utf8'));
    expect(meta.thirdPartyCostIdr).toBe(0);
  }, 30_000);
  it('aggregate without a build says so', async () => {
    const root = mkdtempSync(join(tmpdir(), 'area-'));
    await expect(main(['aggregate', '--out', root])).rejects.toThrow(/run build first/);
  });
});
