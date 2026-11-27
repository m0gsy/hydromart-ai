// AREA-5: sheets 06 to 10 of the area workbook, from the same objects the page shows. No I/O.
// Held and missing hydromart figures are TEXT cells, never a number; the live formulas are sheet
// 10's. Every string cell is neutralised against formula injection. exceljs is loaded lazily.
import type ExcelJS from 'exceljs';

import { competitorFactor, type Source } from './assumptions';
import { B2B_IDS, categoryLabel } from './categories';
import { gridCellCenter } from './grid';
import { b2bLine } from './potential';
import { ASSUMED_CHIP, COUNT_IDS, type BookData, type LevelKey, type Row } from './wilayah';
import type { Hm } from './wilayah-read';
import { monthLabel } from '@/lib/read/format';

export const SHEET_NAMES = ['Kecamatan', 'Kelurahan', 'Sel 1 km', 'Permintaan di luar area', 'Potensi dan asumsi'] as const;
const HELD = 'ditahan (kurang dari 3)';
const NONE = 'belum ada data';
const SCOPED = 'Hanya peran yang membaca semua depot melihat permintaan di luar area.';
const INPUT_FILL: ExcelJS.Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFF2CC' } };
const SOURCE_TEXT: Record<Source, string> = { ASSUMED: ASSUMED_CHIP, TYPED: 'diketik', SURVEY: 'hasil survei' };

/** A grid cell id ("-687:11869") is data, kept as it is, in a text-format column. */
const GRID_ID = /^-?\d+:-?\d+$/;
/** A text that starts like a formula gets a quote in front, so a viewer never runs it. */
export const neutralise = (s: string): string => (/^[=+\-@\t\r]/.test(s) && !GRID_ID.test(s) ? `'${s}` : s);
const cellOf = (h: Hm): number | string => (h.kind === 'value' ? h.v : h.kind === 'held' ? HELD : NONE);
const text = <T,>(v: T): T | string => (typeof v === 'string' ? neutralise(v) : v);

type Sheet = ExcelJS.Worksheet;
const addRow = (ws: Sheet, values: (ExcelJS.CellValue | undefined)[]) => ws.addRow(values.map((v) => text(v)));
function header(ws: Sheet, cols: string[]) {
  const row = ws.addRow(cols);
  row.font = { bold: true };
  ws.views = [{ state: 'frozen', ySplit: 1 }];
}

export function footerLines(d: BookData, extra: string[] = []): string[] {
  const { a, dataset, bulan } = d.sh;
  return [
    ...dataset.attributions,
    `ESTIMASI. Asumsi ${a.version === null ? 'nilai awal dari kode, belum ada versi tersimpan' : `versi ${a.version} berlaku mulai ${a.effectiveFrom}`}.`,
    `Pelanggan dan permintaan ${bulan}: Aplikasi Ops HYDROMART; sel kurang dari 3 ditahan, tidak ada nama atau alamat.`,
    ...extra,
  ];
}
function footer(ws: Sheet, lines: string[]) {
  ws.addRow([]);
  for (const l of lines) addRow(ws, [l]);
}

const COUNT_HEADERS = COUNT_IDS.map((id) => `Usaha: ${categoryLabel(id)}`);
const E = ' (ESTIMASI)';

const why = (r: Row) => (r.b2c?.reason === 'provinsi' ? 'pangsa provinsi belum diisi' : r.b2c?.reason === 'bps' ? 'data BPS belum diisi' : NONE);

function regionSheet(ws: Sheet, d: BookData, level: LevelKey, rows: Row[], truncated: boolean) {
  const kec = level === 'kecamatan';
  const cell = level === 'sel';
  header(ws, [
    'Kode', ...(level === 'kelurahan' ? ['Kode kecamatan'] : []), ...(cell ? ['Lat tengah', 'Lng tengah'] : ['Nama']), 'Dilayani depot', ...COUNT_HEADERS,
    'Total usaha', '% punya telepon', 'Umur data (hari, median)', `Prospek berkualitas${E}`, `Potensi B2B (galon/bulan)${E}`, `Omzet (Rp/bulan)${E}`, `Margin (Rp/bulan)${E}`,
    'Prospek sekarang', 'Jadi pelanggan', 'Kunjungan', 'Pelanggan', 'Pesanan', 'Galon terjual', 'Belum terlayani',
    ...(kec ? ['Rumah tangga (BPS)', `Potensi B2C (rumah tangga)${E}`, `Celah B2C (rumah tangga)${E}`] : []),
  ]);
  ws.getColumn(1).numFmt = '@';
  for (const r of rows) {
    const c = cell ? gridCellCenter(r.code) : null;
    const row = addRow(ws, [
      r.code, ...(level === 'kelurahan' ? [r.code.slice(0, 7)] : []), ...(c ? [c.lat, c.lng] : [r.name]), r.depot || 'di luar area',
      ...COUNT_IDS.map((id) => r.counts[id] ?? 0),
      r.businesses, r.pctWithPhone, r.ageMedian ?? NONE, r.prospek, r.volume, r.omzet, r.margin,
      cellOf(r.b01), cellOf(r.b02), cellOf(r.b03), cellOf(r.r01), cellOf(r.orders), cellOf(r.galon), d.sh.networkWide ? cellOf(r.r02) : 'hanya untuk peran yang membaca semua depot',
      ...(kec ? [r.b2c?.households ?? 'data BPS belum diisi', r.b2c?.potensiRt ?? why(r), r.b2c?.celahRt ?? (r.b2c?.potensiRt != null && r.aktual ? cellOf(r.aktual) : why(r))] : []),
    ]);
    row.getCell(1).numFmt = '@';
  }
  const note = level === 'kelurahan' ? ['B2C: hanya tingkat kecamatan.'] : level === 'sel' ? ['B2C: hanya tingkat kecamatan.'] : [];
  footer(ws, footerLines(d, [
    ...note,
    ...(truncated ? [`Hanya ${rows.length} baris dengan usaha terbanyak.`] : []),
    ...(level === 'kecamatan' ? ['Potensi dan B2C dihitung pada bulan ke-6 (stabil); rumusnya hidup di sheet Potensi dan asumsi.'] : []),
  ]));
}

function unservedSheet(ws: Sheet, d: BookData) {
  const l = d.luar;
  header(ws, [
    'Sel 1 km', 'Lat tengah', 'Lng tengah', ...B2B_IDS.map((id) => categoryLabel(id)), 'Total usaha', 'Prospek di luar area (B-01)', 'permintaanTidakTerlayani',
  ]);
  ws.getColumn(1).numFmt = '@';
  if (!l) {
    addRow(ws, [d.sh.networkWide ? `Pilih Semua depot atau Di luar area. ${SCOPED}` : SCOPED]);
  } else {
    for (const r of l.rows) {
      const c = gridCellCenter(r.code);
      addRow(ws, [r.code, c.lat, c.lng, ...B2B_IDS.map((id) => r.counts[id] ?? 0), B2B_IDS.reduce((n, id) => n + (r.counts[id] ?? 0), 0), null, cellOf(r.r02)]);
    }
    // the bucket's own total: one cell, from the envelope
    addRow(ws, ['Jumlah', null, null, ...B2B_IDS.map(() => null), null, l.opportunity ? (l.opportunity.held || l.opportunity.total === null ? HELD : l.opportunity.total) : NONE, null]);
  }
  footer(ws, footerLines(d, l?.truncated ? [`Hanya ${l.rows.length} baris dengan usaha terbanyak.`] : []));
}

const fill = (ws: Sheet, addr: string) => {
  ws.getCell(addr).fill = INPUT_FILL;
};

function assumptionSheet(ws: Sheet, d: BookData) {
  const { a, dataset, bulan } = d.sh;
  const put = (addr: string, v: ExcelJS.CellValue, input = false, fmt?: string) => {
    ws.getCell(addr).value = text(v) as ExcelJS.CellValue;
    if (input) fill(ws, addr);
    if (fmt) ws.getCell(addr).numFmt = fmt;
  };
  const src = (row: number, key: string, scope = 'all') => put(`D${row}`, SOURCE_TEXT[a.get(key, scope)?.source ?? 'ASSUMED']);
  const num = (row: number, label: string, key: string, scope = 'all', fmt?: string) => {
    put(`A${row}`, label);
    put(`B${row}`, a.num(key, scope), true, fmt);
    src(row, key, scope);
  };
  put('A1', 'Potensi dan asumsi (ESTIMASI)');
  ws.getCell('A1').font = { bold: true };
  put('A2', a.version === null ? 'Belum ada versi asumsi tersimpan: nilai awal dari kode' : `Asumsi versi ${a.version}, berlaku mulai ${monthLabel(`${a.effectiveFrom}-01`)}`);
  put('A3', `Data pasar ${monthLabel(`${dataset.period}-01`)}, rilis ${dataset.release || 'tidak ada'}; bulan pelanggan dan permintaan ${bulan}`);
  num(5, 'weeksPerMonth (minggu per bulan)', 'weeksPerMonth');
  put('A6', 'Bulan ke-n (1 sampai 6)');
  put('B6', 6, true);
  put('A7', 'Kenaikan bertahap bulan ini');
  ws.getCell('B7').value = { formula: 'INDEX($B$9:$G$9,MIN(6,MAX(1,ROUND($B$6,0))))', result: a.rampAt(6) };
  put('A8', 'Bulan ke');
  put('A9', 'Kenaikan bertahap (ramp)');
  for (let i = 1; i <= 6; i += 1) {
    const col = String.fromCharCode(65 + i);
    put(`${col}8`, i);
    put(`${col}9`, a.rampAt(i), true, '0.0%');
  }
  put('H9', SOURCE_TEXT[a.get('ramp', 'ramp:1')?.source ?? 'ASSUMED']);
  num(10, 'hppIdr (HPP per galon)', 'hppIdr', 'all', '#,##0');
  num(11, 'variableCostIdr (biaya variabel per galon)', 'variableCostIdr', 'all', '#,##0');
  (['GROSIR', 'AGEN', 'DEPOT'] as const).forEach((seg, i) => {
    put(`A${12 + i}`, seg);
    put(`B${12 + i}`, a.num('priceIdr', `seg:${seg}`), true, '#,##0');
    src(12 + i, 'priceIdr', `seg:${seg}`);
  });
  num(15, 'householdGallonsPerWeek', 'householdGallonsPerWeek');
  num(16, 'b2cConversion', 'b2cConversion', 'all', '0.0%');
  num(17, 'competitorCutEach', 'competitorCutEach', 'all', '0.0%');
  num(18, 'competitorCutMax', 'competitorCutMax', 'all', '0.0%');
  put('A20', 'Pangsa air isi ulang per provinsi (kode provinsi, refillShare)');
  ['31', '32', '36'].forEach((p, i) => {
    put(`A${21 + i}`, p);
    ws.getCell(`A${21 + i}`).numFmt = '@';
    put(`B${21 + i}`, a.get('refillShare', `prov:${p}`)?.value ?? '', true, '0.0%');
    src(21 + i, 'refillShare', `prov:${p}`);
  });

  put('A25', 'Kategori B2B');
  ['Kategori', 'segment', 'qualifiedShare', 'conversion', 'churnShare', 'gallonsPerWeek', 'Harga (Rp/galon)'].forEach((h, i) => {
    const c = ws.getCell(26, i + 1);
    c.value = h;
    c.font = { bold: true };
  });
  B2B_IDS.forEach((id, i) => {
    const k = 27 + i;
    const s = `cat:${id}`;
    put(`A${k}`, categoryLabel(id));
    put(`B${k}`, a.segmentOf(id), true);
    put(`C${k}`, a.num('qualifiedShare', s), true, '0.0%');
    put(`D${k}`, a.num('conversion', s), true, '0.0%');
    put(`E${k}`, a.num('churnShare', s), true, '0.0%');
    put(`F${k}`, a.num('gallonsPerWeek', s), true);
    ws.getCell(`G${k}`).value = { formula: `INDEX($B$12:$B$14,MATCH(B${k},$A$12:$A$14,0))`, result: a.priceFor(id) };
    ws.getCell(`G${k}`).numFmt = '#,##0';
    put(`H${k}`, SOURCE_TEXT[a.get('conversion', s)?.source ?? 'ASSUMED']);
  });

  // depots: inputs and the cap (rows 43..), then the detail block they sum
  const depots = d.hl.depots.filter((x) => x.code !== null);
  const nd = depots.length;
  const s0 = 43;
  const dh = s0 + nd + 1; // detail header row
  const f = dh + 1;
  const l = f + nd * B2B_IDS.length - 1;
  ['Depot', 'capacityGallons', 'fixedCostIdr', 'Volume tanpa batas (galon/bulan)', 'Faktor batas', 'Volume dibatasi (galon/bulan)', 'Omzet (Rp/bulan)', 'Margin (Rp/bulan)', 'Margin setelah biaya tetap (Rp/bulan)'].forEach((h, i) => {
    const c = ws.getCell(42, i + 1);
    c.value = h;
    c.font = { bold: true };
  });
  depots.forEach((x, di) => {
    const s = s0 + di;
    const code = x.code as string;
    const p = x.p;
    put(`A${s}`, code);
    put(`B${s}`, a.depotCapacity(code), true, '#,##0');
    put(`C${s}`, a.depotFixedCost(code), true, '#,##0');
    const sum = (col: string) => `SUMIF($A$${f}:$A$${l},A${s},$${col}$${f}:$${col}$${l})`;
    ws.getCell(`D${s}`).value = { formula: sum('F'), result: p.volumeTanpaBatas };
    ws.getCell(`E${s}`).value = { formula: `IF(D${s}=0,1,MIN(1,B${s}/D${s}))`, result: p.factor };
    ws.getCell(`F${s}`).value = { formula: `D${s}*E${s}`, result: p.volume };
    ws.getCell(`G${s}`).value = { formula: sum('H'), result: p.omzet };
    ws.getCell(`H${s}`).value = { formula: sum('I'), result: p.margin };
    ws.getCell(`I${s}`).value = { formula: `H${s}-C${s}`, result: p.marginAfterFixed };
    for (const c of ['D', 'F', 'G', 'H', 'I']) ws.getCell(`${c}${s}`).numFmt = '#,##0.0';
    ws.getCell(`E${s}`).numFmt = '0.0%';
  });
  ['Depot', 'Kategori', 'Usaha ber-telepon (data pasar, menurut kecamatan)', 'Prospek berkualitas', 'Pelanggan', 'Volume tanpa batas (galon/bulan)', 'Volume dibatasi (galon/bulan)', 'Omzet (Rp/bulan)', 'Margin (Rp/bulan)'].forEach((h, i) => {
    const c = ws.getCell(dh, i + 1);
    c.value = h;
    c.font = { bold: true };
  });
  depots.forEach((x, di) => {
    const s = s0 + di;
    B2B_IDS.forEach((id, ci) => {
      const r = f + di * B2B_IDS.length + ci;
      const k = 27 + ci;
      const withPhone = x.rows.find((q) => q.category === id)?.withPhone ?? 0;
      const free = b2bLine(a, { category: id, withPhone });
      const line = b2bLine(a, { category: id, withPhone }, { capFactor: x.p.factor });
      put(`A${r}`, x.code);
      put(`B${r}`, categoryLabel(id));
      put(`C${r}`, withPhone);
      ws.getCell(`D${r}`).value = { formula: `C${r}*$C$${k}`, result: line.prospek };
      ws.getCell(`E${r}`).value = { formula: `D${r}*$D$${k}`, result: line.pelanggan };
      ws.getCell(`F${r}`).value = { formula: `E${r}*$B$7*(1-$E$${k})*$F$${k}*$B$5`, result: free.volumeTanpaBatas };
      ws.getCell(`G${r}`).value = { formula: `F${r}*$E$${s}`, result: line.volume };
      ws.getCell(`H${r}`).value = { formula: `G${r}*$G$${k}`, result: line.omzet };
      ws.getCell(`I${r}`).value = { formula: `G${r}*($G$${k}-$B$10-$B$11)`, result: line.margin };
    });
  });

  // B2C block: kecamatan only
  const b = nd === 0 ? dh + 2 : l + 2;
  const bh = ['Kode kecamatan', 'Nama', 'Rumah tangga (BPS)', 'Pangsa air isi ulang', 'Pesaing (depot air)', 'Faktor pesaing', 'Potensi (rumah tangga)', 'Potensi (galon/bulan)', 'Pelanggan aktual (batas atas)', 'Celah (rumah tangga)', 'Celah (galon/bulan)', 'Omzet celah (Rp/bulan)', 'Margin celah (Rp/bulan)'];
  bh.forEach((h, i) => {
    const c = ws.getCell(b, i + 1);
    c.value = h;
    c.font = { bold: true };
  });
  const cut = { each: a.num('competitorCutEach'), max: a.num('competitorCutMax') };
  const b2cRows = d.levels.kecamatan.rows.filter((r) => r.b2c);
  b2cRows.forEach((row, i) => {
    const r = b + 1 + i;
    const c = row.b2c as NonNullable<Row['b2c']>;
    put(`A${r}`, row.code);
    ws.getCell(`A${r}`).numFmt = '@';
    put(`B${r}`, row.name);
    if (c.households !== null) put(`C${r}`, c.households);
    ws.getCell(`D${r}`).value = { formula: `IFERROR(INDEX($B$21:$B$23,MATCH(LEFT(A${r},2),$A$21:$A$23,0)),"")`, result: c.refillShare ?? '' };
    put(`E${r}`, c.competitors);
    ws.getCell(`F${r}`).value = { formula: `1-MIN($B$18,E${r}*$B$17)`, result: competitorFactor(c.competitors, cut.each, cut.max) };
    const ok = (v: number | null) => v ?? '';
    ws.getCell(`G${r}`).value = { formula: `IF(AND(ISNUMBER(C${r}),ISNUMBER(D${r})),C${r}*D${r}*$B$16*F${r},"")`, result: ok(c.potensiRt) };
    ws.getCell(`H${r}`).value = { formula: `IF(ISNUMBER(G${r}),G${r}*$B$15*$B$5,"")`, result: ok(c.potensiGalon) };
    put(`I${r}`, row.aktual ? cellOf(row.aktual) : NONE);
    ws.getCell(`J${r}`).value = { formula: `IF(AND(ISNUMBER(G${r}),ISNUMBER(I${r})),MAX(0,G${r}-I${r}),"")`, result: ok(c.celahRt) };
    ws.getCell(`K${r}`).value = { formula: `IF(ISNUMBER(J${r}),J${r}*$B$15*$B$5,"")`, result: ok(c.celahGalon) };
    ws.getCell(`L${r}`).value = { formula: `IF(ISNUMBER(K${r}),K${r}*$B$14,"")`, result: ok(c.omzet) };
    ws.getCell(`M${r}`).value = { formula: `IF(ISNUMBER(K${r}),K${r}*($B$14-$B$10-$B$11),"")`, result: ok(c.margin) };
  });
  const tail = b + b2cRows.length + 2;
  [...footerLines(d, [
    'Sel kuning adalah masukan; ubah, dan semua hitungan ikut berubah saat dibuka di Excel.',
    'Potensi per depot dihitung menurut kecamatan (perkiraan kasar); B2B dibatasi kapasitas depot, B2C belum dibatasi kapasitas.',
    'Usaha yang sudah jadi pelanggan tidak dikurangkan (datanya tidak ada).',
    ...(d.hl.truncated || d.hl.moreDepots ? ['Daftar depot atau baris dibatasi; lihat halaman Wilayah.'] : []),
  ])].forEach((line, i) => put(`A${tail + i}`, line));
  ws.columns.forEach((col) => {
    col.width = 22;
  });
}

/** The five sheets, in order, as an ExcelJS workbook; the caller writes the bytes. */
export async function buildWilayahWorkbook(d: BookData): Promise<ExcelJS.Workbook> {
  const { default: Excel } = await import('exceljs');
  const wb = new Excel.Workbook();
  const [s06, s07, s08, s09, s10] = SHEET_NAMES.map((n) => wb.addWorksheet(n));
  regionSheet(s06 as Sheet, d, 'kecamatan', d.levels.kecamatan.rows, d.levels.kecamatan.truncated);
  regionSheet(s07 as Sheet, d, 'kelurahan', d.levels.kelurahan.rows, d.levels.kelurahan.truncated);
  regionSheet(s08 as Sheet, d, 'sel', d.levels.sel.rows, d.levels.sel.truncated);
  unservedSheet(s09 as Sheet, d);
  assumptionSheet(s10 as Sheet, d);
  wb.calcProperties.fullCalcOnLoad = true;
  return wb;
}
