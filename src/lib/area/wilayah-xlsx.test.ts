import type ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';

import { buildAssumptions, defaultEntries, type Entry } from './assumptions';
import { B2B_IDS } from './categories';
import { b2bLine, b2cLine, depotPotential } from './potential';
import { COUNT_IDS, type BookData, type Row } from './wilayah';
import { buildWilayahWorkbook, neutralise, SHEET_NAMES } from './wilayah-xlsx';

const typed = (key: string, scope: string, num: number): Entry => ({ key, scope, num, text: null, source: 'TYPED' });
const entries = (extra: Entry[]) => [...extra, ...defaultEntries().filter((d) => !extra.some((e) => e.key === d.key && e.scope === d.scope))];
const A = buildAssumptions(3, '2026-10', entries([typed('capacityGallons', 'depot:D1', 500), typed('households', 'kec:3171010', 50_000)]));
const ATTR = 'Contains data from Badan Pusat Statistik (BPS), via OCHA ROAP / HDX, CC BY-IGO';
const none = { kind: 'none' } as const;
const val = (v: number) => ({ kind: 'value', v }) as const;

function row(code: string, over: Partial<Row> = {}): Row {
  const lines = B2B_IDS.map((id) => b2bLine(A, { category: id, withPhone: id === 'kos' ? 200 : id === 'pesantren' ? 40 : 0 }));
  return {
    code, name: `Kecamatan Contoh ${code}`, depot: 'D1', businesses: 400, withPhone: 240, pctWithPhone: 0.6, ageMedian: 30,
    counts: Object.fromEntries(COUNT_IDS.map((id) => [id, id === 'kos' ? 300 : 0])),
    prospek: lines.reduce((n, l) => n + l.prospek, 0), volume: lines.reduce((n, l) => n + l.volumeTanpaBatas, 0), omzet: lines.reduce((n, l) => n + l.omzet, 0), margin: lines.reduce((n, l) => n + l.margin, 0),
    b01: val(4), b02: val(1), b03: val(2), r01: val(200), orders: val(40), galon: val(90), r02: val(5),
    b2c: null, aktual: null, ...over,
  };
}
const hlRows = [{ category: 'kos', withPhone: 200 }, { category: 'pesantren', withPhone: 40 }];
function book(over: Partial<BookData> = {}, kec: Row[] = [row('3171010', { b2c: b2cLine(A, '3171010', 8, 200), aktual: val(200) })]): BookData {
  return {
    sh: {
      now: 0, a: A, bulan: '2026-10', networkWide: true, depot: undefined, filter: {}, depots: [{ code: 'D1', name: 'Depot Satu' }], asked: {} as never,
      dataset: { id: '00000000-0000-4000-8000-0000000000d1', period: '2026-11', release: '2026-11-18.0', attributions: [ATTR] } as never,
    },
    hl: { depots: [{ code: 'D1', rows: hlRows, p: depotPotential(A, 'D1', hlRows) }, { code: null, rows: hlRows, p: depotPotential(A, null, hlRows) }], truncated: false, moreDepots: false },
    levels: { kecamatan: { rows: kec, truncated: false }, kelurahan: { rows: [row('3171010001')], truncated: false }, sel: { rows: [row('-687:11869', { name: '', depot: '' })], truncated: true } },
    luar: { rows: [row('-687:11869', { depot: '', r02: { kind: 'held' } })], truncated: false, opportunity: { held: false, total: 7 } },
    ...over,
  };
}
const num = (ws: ExcelJS.Worksheet, a: string) => Number(ws.getCell(a).value as number);
// exceljs keeps no cached result of 0 (a falsy result is dropped); a viewer that does not recalculate shows it empty, Excel recalculates on load.
const result = (ws: ExcelJS.Worksheet, a: string) => (ws.getCell(a).value as { result?: number }).result ?? 0;
const formula = (ws: ExcelJS.Worksheet, a: string) => (ws.getCell(a).value as { formula: string }).formula;
const sheets = async (b: BookData) => {
  const wb = await buildWilayahWorkbook(b);
  return { wb, byName: Object.fromEntries(SHEET_NAMES.map((n) => [n, wb.getWorksheet(n)])) as Record<(typeof SHEET_NAMES)[number], ExcelJS.Worksheet> };
};
const allCells = (wb: ExcelJS.Workbook) => wb.worksheets.flatMap((ws) => ws.getSheetValues().flatMap((r) => (Array.isArray(r) ? r : [])));

describe('workbook', () => {
  it('has the five sheets in order, recalculates on load, and every sheet carries the attribution and ESTIMASI footers', async () => {
    const { wb } = await sheets(book());
    expect(wb.worksheets.map((w) => w.name)).toEqual(['Kecamatan', 'Kelurahan', 'Sel 1 km', 'Permintaan di luar area', 'Potensi dan asumsi']);
    expect(wb.calcProperties.fullCalcOnLoad).toBe(true);
    for (const ws of wb.worksheets) {
      const t = JSON.stringify(ws.getSheetValues());
      expect(t).toContain(ATTR);
      expect(t).toContain('ESTIMASI. Asumsi versi 3 berlaku mulai 2026-10');
      expect(t).toContain('tidak ada nama atau alamat');
    }
  });

  it('writes sheet 10 formulas at the fixed addresses', async () => {
    const { byName } = await sheets(book());
    const ws = byName['Potensi dan asumsi'];
    expect(formula(ws, 'B7')).toBe('INDEX($B$9:$G$9,MIN(6,MAX(1,ROUND($B$6,0))))');
    expect(formula(ws, 'G27')).toBe('INDEX($B$12:$B$14,MATCH(B27,$A$12:$A$14,0))');
    expect(formula(ws, 'D43')).toBe('SUMIF($A$46:$A$58,A43,$F$46:$F$58)');
    expect(formula(ws, 'E43')).toBe('IF(D43=0,1,MIN(1,B43/D43))');
    expect(formula(ws, 'F43')).toBe('D43*E43');
    expect(formula(ws, 'I43')).toBe('H43-C43');
    expect(ws.getCell('A46').value).toBe('D1');
    expect(formula(ws, 'F46')).toBe('E46*$B$7*(1-$E$27)*$F$27*$B$5');
    expect(formula(ws, 'G46')).toBe('F46*$E$43');
    expect(formula(ws, 'I46')).toBe('G46*($G$27-$B$10-$B$11)');
    expect(ws.getCell('B5').value).toBe(4.33);
    expect(ws.getCell('B6').value).toBe(6);
    expect(ws.getCell('D5').value).toContain('ASUMSI AWAL');
    expect(ws.getCell('B5').fill).toMatchObject({ fgColor: { argb: 'FFFFF2CC' } });
    // the B2C block: header row 60, first row 61
    expect(ws.getCell('A61').value).toBe('3171010');
    expect(formula(ws, 'F61')).toBe('1-MIN($B$18,E61*$B$17)');
    expect(formula(ws, 'G61')).toBe('IF(AND(ISNUMBER(C61),ISNUMBER(D61)),C61*D61*$B$16*F61,"")');
    expect(formula(ws, 'D61')).toBe('IFERROR(INDEX($B$21:$B$23,MATCH(LEFT(A61,2),$A$21:$A$23,0)),"")');
  });

  it('every formula result equals the formula recomputed from the cell inputs and the pure function (vectors 1, 3, 4)', async () => {
    const { byName } = await sheets(book());
    const ws = byName['Potensi dan asumsi'];
    const p = depotPotential(A, 'D1', hlRows);
    // vector 3: capacity 500, kos 200 + pesantren 40
    expect(num(ws, 'B43')).toBe(500);
    const rowsOf = (cat: number) => 46 + cat;
    const free = (r: number, k: number) => result(ws, `E${r}`) * result(ws, 'B7') * (1 - num(ws, `E${k}`)) * num(ws, `F${k}`) * num(ws, 'B5');
    let volume = 0;
    for (let ci = 0; ci < B2B_IDS.length; ci += 1) {
      const r = rowsOf(ci);
      const k = 27 + ci;
      expect(result(ws, `D${r}`)).toBeCloseTo(num(ws, `C${r}`) * num(ws, `C${k}`), 9);
      expect(result(ws, `E${r}`)).toBeCloseTo(result(ws, `D${r}`) * num(ws, `D${k}`), 9);
      expect(result(ws, `F${r}`)).toBeCloseTo(free(r, k), 9);
      volume += result(ws, `F${r}`);
    }
    expect(result(ws, 'F46')).toBeCloseTo(415.68, 9); // vector 1
    expect(volume).toBeCloseTo(665.088, 9);
    expect(result(ws, 'D43')).toBeCloseTo(volume, 9);
    expect(result(ws, 'E43')).toBeCloseTo(Math.min(1, 500 / volume), 12);
    expect(result(ws, 'F43')).toBeCloseTo(500, 9);
    expect(result(ws, 'F43')).toBeCloseTo(p.volume, 9);
    expect(result(ws, 'G43')).toBeCloseTo(3_000_000, 4);
    expect(result(ws, 'H43')).toBeCloseTo(1_250_000, 4);
    expect(result(ws, 'I43')).toBeCloseTo(-10_750_000, 4);
    // vector 4: B2C
    expect(num(ws, 'C61')).toBe(50_000);
    expect(result(ws, 'D61')).toBeCloseTo(0.3, 9);
    expect(result(ws, 'F61')).toBeCloseTo(0.84, 9);
    expect(result(ws, 'G61')).toBeCloseTo(num(ws, 'C61') * result(ws, 'D61') * num(ws, 'B16') * result(ws, 'F61'), 9);
    expect(result(ws, 'G61')).toBeCloseTo(630, 9);
    expect(result(ws, 'H61')).toBeCloseTo(6819.75, 6);
    expect(result(ws, 'J61')).toBeCloseTo(430, 9);
    expect(result(ws, 'K61')).toBeCloseTo(4654.75, 6);
    expect(result(ws, 'L61')).toBeCloseTo(32_583_250, 3);
    expect(result(ws, 'M61')).toBeCloseTo(16_291_625, 3);
  });

  it('held and missing figures are text; BPS-missing households stay blank, never 0', async () => {
    const held = row('3171020', { r01: { kind: 'held' }, orders: { kind: 'held' }, galon: { kind: 'held' }, b01: none, b2c: b2cLine(A, '3171020', 0, null), aktual: { kind: 'held' } });
    const { byName, wb } = await sheets(book({}, [held]));
    const kec = byName.Kecamatan;
    const header = (kec.getRow(1).values as string[]).slice(1);
    const at = (name: string) => kec.getCell(2, header.indexOf(name) + 1).value;
    expect(at('Pelanggan')).toBe('ditahan (kurang dari 3)');
    expect(at('Pesanan')).toBe('ditahan (kurang dari 3)');
    expect(at('Prospek sekarang')).toBe('belum ada data');
    expect(at('Rumah tangga (BPS)')).toBe('data BPS belum diisi');
    expect(byName['Potensi dan asumsi'].getCell('C61').value).toBeNull();
    for (const c of allCells(wb)) {
      const s = typeof c === 'object' && c !== null && 'result' in c ? String((c as { result: unknown }).result) : String(c);
      expect(s).not.toMatch(/\b(null|undefined|NaN)\b/);
    }
  });

  it('neutralises strings that start like a formula and never writes a phone-like or personal cell', async () => {
    expect(neutralise('=1+1')).toBe("'=1+1");
    expect(neutralise('+62')).toBe("'+62");
    expect(neutralise('-5')).toBe("'-5");
    expect(neutralise('@x')).toBe("'@x");
    expect(neutralise('\tx')).toBe("'\tx");
    expect(neutralise('Kecamatan')).toBe('Kecamatan');
    expect(neutralise('-687:11869')).toBe('-687:11869');
    const evil = row('3171010', { name: '=HYPERLINK("http://x")' });
    const { byName, wb } = await sheets(book({}, [evil]));
    expect(byName.Kecamatan.getCell('B2').value).toBe(`'=HYPERLINK("http://x")`);
    for (const c of allCells(wb)) if (typeof c === 'string') expect(c).not.toMatch(/(?:\+62|\b08)\d{8,}/);
  });

  it('a scoped caller gets one text row on sheet 09 and no numbers there; a truncated level says so', async () => {
    const { byName } = await sheets(book({ luar: null, sh: { ...book().sh, networkWide: false } }));
    const ws = byName['Permintaan di luar area'];
    expect(ws.getCell('A2').value).toContain('Hanya peran yang membaca semua depot');
    const numbers = (ws.getSheetValues().flatMap((r) => (Array.isArray(r) ? r : [])) as unknown[]).filter((v) => typeof v === 'number');
    expect(numbers).toEqual([]);
    expect(JSON.stringify(byName['Sel 1 km'].getSheetValues())).toContain('Hanya 1 baris dengan usaha terbanyak');
    expect(byName.Kecamatan.getCell(2, 1).numFmt).toBe('@');
  });

  it('sheet 09 for a network caller: opportunity bucket total in one cell, R-02 held as text', async () => {
    const { byName } = await sheets(book());
    const ws = byName['Permintaan di luar area'];
    expect(ws.getCell('A2').value).toBe('-687:11869');
    expect(ws.getCell('S2').value).toBe('ditahan (kurang dari 3)');
    expect(ws.getCell('R3').value).toBe(7);
  });
});
