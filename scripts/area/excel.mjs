// The Excel prototype (spec 3.10): 10 sheets, in this order, with live formulas on sheet 10.
// Sheet 02 carries names and phones: local use only; `noProspects` leaves it with headers only.
import ExcelJS from 'exceljs';
import { aggregate, attributionsFor } from './aggregate.mjs';
import { CANDIDATE_COLUMNS, groupCandidates, planFiles } from './candidates.mjs';
import { CATEGORIES } from './categories.mjs';
import { gridCellCenter } from './grid.mjs';

export const SHEETS = [
  '01 Ringkasan depot', '02 Prospek', '03 Kunjungan', '04 Tahap per PIC', '05 Jangan hubungi',
  '06 Kecamatan', '07 Kelurahan', '08 Sel 1 km', '09 Permintaan di luar area', '10 Potensi dan asumsi',
];
export const ASSUMPTION_NOTE = 'ASUMSI AWAL, ganti dengan hasil survei Tahap 1';
const WEEKS_PER_MONTH = 4.33;
const INPUT_FILL = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFF2CC' } };
const TEXT_COLUMNS = ['phone', 'kecamatanCode', 'kelurahanCode', 'gridCell', 'sourceId', 'ownerDepotCode'];

const B2B = CATEGORIES.filter((c) => c.kind === 'b2b');
const LABEL = Object.fromEntries(CATEGORIES.map((c) => [c.id, c.label]));
LABEL.unmapped = 'Belum terpetakan';
const ALL_CATEGORIES = [...CATEGORIES.map((c) => c.id), 'unmapped'];

const header = (ws, cols) => {
  const row = ws.addRow(cols);
  row.font = { bold: true };
  if (ws.rowCount === 1) ws.views = [{ state: 'frozen', ySplit: 1 }];
  return row;
};
const footer = (ws, lines) => {
  ws.addRow([]);
  for (const l of lines) ws.addRow([l]);
};

/** Pivot the aggregate rows of one level to one row per code: counts per category and totals. */
function pivot(rows, level) {
  const map = new Map();
  for (const r of rows.filter((x) => x.level === level)) {
    const e = map.get(r.code) ?? { code: r.code, name: r.name, servedByDepot: r.servedByDepot, counts: {} };
    if (r.category === 'all') Object.assign(e, { total: r.businesses, pct: Number(r.pctWithPhone), age: r.dataAgeDaysMedian });
    else e.counts[r.category] = r.businesses;
    map.set(r.code, e);
  }
  return [...map.values()];
}

const regionSheet = (ws, items, { parent, centre, areaLabel }) => {
  header(ws, [
    'Kode', ...(parent ? ['Kode kecamatan'] : []), ...(centre ? ['Lat tengah', 'Lng tengah'] : ['Nama']),
    ...ALL_CATEGORIES.map((c) => LABEL[c]), 'Total', '% punya telepon', 'Umur data (hari, median)', areaLabel,
  ]);
  for (const e of items) {
    const c = centre ? gridCellCenter(e.code) : null;
    ws.addRow([
      e.code, ...(parent ? [parent.get(e.code) ?? ''] : []),
      ...(centre ? [c.lat, c.lng] : [e.name]),
      ...ALL_CATEGORIES.map((id) => e.counts[id] ?? 0), e.total, e.pct, e.age, e.servedByDepot || (centre ? 'di luar area' : ''),
    ]);
  }
};

/**
 * @param {{businesses:object[], depots:object[], regions:object, runDate:string, generatedAt:string,
 *   release?:string, bbox?:object|null, noProspects?:boolean, minCategoryConfidence?:number,
 *   maxRows?:number, parts?:number}} input
 * @returns {ExcelJS.Workbook}
 */
export function buildWorkbook(input) {
  const { businesses, depots, runDate, noProspects = false } = input;
  const { rows: agg } = aggregate(input);
  const attributions = attributionsFor(businesses, input.release ?? '', runDate);
  const groups = groupCandidates(businesses, { minCategoryConfidence: input.minCategoryConfidence });
  groups.delete('agen-galon');
  const candidates = planFiles(groups, { maxRows: input.maxRows, parts: input.parts }).flatMap((f) => f.rows);

  const wb = new ExcelJS.Workbook();
  const sheets = SHEETS.map((name) => wb.addWorksheet(name));
  const [s01, s02, s03, s04, s05, s06, s07, s08, s09, s10] = sheets;

  // Sheet 10 first (its cell addresses are referenced by sheet 01): inputs on top, formulas below.
  const FIRST_INPUT = 5;
  s10.addRow(['Potensi dan asumsi: ubah sel kuning, semua hitungan ikut berubah']).font = { bold: true };
  s10.addRow(['hargaB2BPerGalon (Rp)', 0, ASSUMPTION_NOTE]);
  s10.getCell('B2').fill = INPUT_FILL;
  s10.addRow([]);
  header(s10, ['Kategori', 'gallonsPerWeek', 'conversion', 'Catatan']);
  B2B.forEach((c) => {
    const r = s10.addRow([c.label, 0, 0, ASSUMPTION_NOTE]);
    r.getCell(2).fill = INPUT_FILL;
    r.getCell(3).fill = INPUT_FILL;
  });
  s10.addRow([]);
  const CALC_HEADER = FIRST_INPUT + B2B.length + 1;
  header(s10, ['Depot', 'Kategori', 'Bisnis di area', 'Potensi Rp per bulan']);
  const inArea = (depot, id) => businesses.filter((b) => b.ownerDepotCode === depot && b.category === id).length;
  const firstCalc = CALC_HEADER + 1;
  let r = firstCalc;
  for (const d of depots) {
    B2B.forEach((c, i) => {
      const inp = FIRST_INPUT + i;
      s10.addRow([d.code, c.label, inArea(d.code, c.id), { formula: `C${r}*B${inp}*$B$2*C${inp}*${WEEKS_PER_MONTH}`, result: 0 }]);
      r += 1;
    });
  }
  const lastCalc = r - 1;
  s10.columns.forEach((col) => { col.width = 24; });

  header(s01, [
    'Kode', 'Nama', 'Radius (km) atau "gambar"', ...B2B.map((c) => c.label),
    'Baris prospek', '% punya telepon', 'Potensi Rp per bulan',
  ]);
  depots.forEach((d, i) => {
    const mine = candidates.filter((c) => c.ownerDepotCode === d.code);
    const row = s01.addRow([
      d.code, d.name, d.serviceArea ? 'gambar' : (d.serviceRadiusKm ?? ''),
      ...B2B.map((c) => inArea(d.code, c.id)), mine.length,
      mine.length ? Number((mine.filter((c) => c.phone).length / mine.length).toFixed(4)) : '',
      {
        formula: `SUMIF('${SHEETS[9]}'!$A$${firstCalc}:$A$${lastCalc},A${i + 2},'${SHEETS[9]}'!$D$${firstCalc}:$D$${lastCalc})`,
        result: 0,
      },
    ]);
    row.getCell(row.cellCount).numFmt = '#,##0';
  });

  const cols02 = [...CANDIDATE_COLUMNS, 'kecamatanName', 'kelurahanName', 'kategori', 'tahap', 'PIC'];
  header(s02, cols02);
  s02.columns.forEach((col, i) => {
    if (TEXT_COLUMNS.includes(cols02[i])) col.numFmt = '@';
  });
  if (!noProspects) {
    for (const c of candidates) {
      const row = s02.addRow(cols02.map((k) => {
        if (k === 'kategori') return LABEL[c.category];
        if (k === 'fetchedDate') return runDate;
        if (k === 'tahap' || k === 'PIC') return '';
        return c[k] ?? '';
      }));
      cols02.forEach((k, i) => {
        if (TEXT_COLUMNS.includes(k)) row.getCell(i + 1).numFmt = '@';
      });
    }
  }
  footer(s02, attributions);

  header(s03, ['Prospek', 'PIC', 'Tanggal', 'GPS cocok', 'Hasil']);
  header(s04, ['PIC', 'Tahap', 'Jumlah']);
  header(s05, ['Depot', 'jumlah']);
  for (const d of depots) s05.addRow([d.code, '']);
  s05.addRow([]);
  s05.addRow(['Hanya jumlah. Nama dan nomor tidak pernah tampil di sini. Diisi dari ekspor AREA-1.']);

  const kelParent = new Map(businesses.filter((b) => b.kelurahanCode).map((b) => [b.kelurahanCode, b.kecamatanCode]));
  regionSheet(s06, pivot(agg, 'kecamatan'), { areaLabel: 'Dilayani depot' });
  footer(s06, attributions);
  regionSheet(s07, pivot(agg, 'kelurahan'), { parent: kelParent, areaLabel: 'Dilayani depot' });
  regionSheet(s08, pivot(agg, 'cell1km'), { centre: true, areaLabel: 'Dilayani depot' });

  // Opportunity businesses (no depot serves them) per cell and B2B category.
  const open = new Map();
  for (const b of businesses.filter((x) => x.kind === 'b2b' && !x.ownerDepotCode)) {
    const e = open.get(b.gridCell) ?? {};
    e[b.category] = (e[b.category] ?? 0) + 1;
    open.set(b.gridCell, e);
  }
  header(s09, ['Sel 1 km', 'Lat tengah', 'Lng tengah', ...B2B.map((c) => c.label), 'Total', 'permintaanTidakTerlayani']);
  for (const [cell, e] of [...open].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const c = gridCellCenter(cell);
    s09.addRow([cell, c.lat, c.lng, ...B2B.map((x) => e[x.id] ?? 0), Object.values(e).reduce((a, b) => a + b, 0), '']);
  }
  for (const ws of [s06, s07, s08]) ws.getColumn(1).numFmt = '@';
  s09.getColumn(1).numFmt = '@';
  return wb;
}
