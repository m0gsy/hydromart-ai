// AI-30c D2: the export pack of one campaign, as an xlsx the person types into Meta Ads Manager by hand. Only APPROVED and LIVE
// variants. Every text cell is neutralised like csvCell (a leading = + - @ never runs as a formula). Nothing here sends
// anything anywhere; exceljs is loaded lazily, as in the wilayah download.
import type ExcelJS from 'exceljs';

import { neutralise } from '@/lib/area/wilayah-xlsx';
import { wibDate } from '@/lib/read/format';

import { AD_CTA, AD_DESTINATION, AD_FORMAT, AD_STATUS } from './labels';
import { checksOf } from './service';

/** A stored variant with its cited claims (the shape `checksOf` reads). */
export type PackVariant = Parameters<typeof checksOf>[0];
export type PackData = {
  campaign: { code: string; name: string; objective: string; plannedStart: string | null; plannedEnd: string | null; budgetIdrPlanned: number | null };
  variants: PackVariant[];
  /** AI_WEB_URL without a trailing slash; blank when not set. */
  base: string;
  /** WhatsApp number 3 as digits when it is ready, else null. */
  waNumber: string | null;
  gate: { legal: boolean; meta: boolean };
  now: Date;
};

/** The link a lead-form ad points to: it carries the campaign code and the variant code into the lead's attribution. */
export const formUrl = (base: string, campaignCode: string, variantCode: string): string => `${base}/daftar-mitra?src=${campaignCode}&utm_content=${variantCode}&utm_medium=paid`;

const destinationOf = (d: PackData, v: PackVariant): string =>
  v.destination === 'FORMULIR' ? (d.base ? formUrl(d.base, d.campaign.code, v.code) : 'AI_WEB_URL belum diisi') : v.destination === 'FORMULIR_META' ? (v.metaFormId ?? '') : d.waNumber ? `https://wa.me/${d.waNumber}` : 'Nomor WhatsApp 3 belum siap';

const put = (ws: ExcelJS.Worksheet, values: (ExcelJS.CellValue | undefined)[]) => ws.addRow(values.map((x) => (typeof x === 'string' ? neutralise(x) : x)));
const head = (ws: ExcelJS.Worksheet, cols: string[]) => {
  ws.addRow(cols).font = { bold: true };
  ws.views = [{ state: 'frozen', ySplit: 1 }];
};
const pass = (b: boolean) => (b ? 'Lolos' : 'Gagal');

/** Three sheets: Kampanye, Iklan, Pemeriksaan. */
export async function buildPackWorkbook(d: PackData): Promise<ExcelJS.Workbook> {
  const { default: Excel } = await import('exceljs');
  const wb = new Excel.Workbook();
  const day = wibDate(d.now);

  const k = wb.addWorksheet('Kampanye');
  head(k, ['Isian', 'Nilai']);
  const c = d.campaign;
  put(k, ['Nama kampanye di Meta (ketik persis ini)', c.code]);
  put(k, ['Nama di Tim AI', c.name]);
  put(k, ['Tujuan', c.objective]);
  put(k, ['Rencana mulai', c.plannedStart ?? '']);
  put(k, ['Rencana selesai', c.plannedEnd ?? '']);
  put(k, ['Rencana anggaran (Rp)', c.budgetIdrPlanned ?? '']);
  put(k, ['Wilayah sasaran', `Ketik di Ads Manager menurut peta peluang${d.base ? ` di ${d.base}/wilayah` : ''}.`]);
  put(k, ['Dibuat pada', day]);

  const a = wb.addWorksheet('Iklan');
  head(a, ['Kode variasi', 'Status', 'Format', 'Judul', 'Teks utama', 'Deskripsi', 'Tombol ajakan', 'Tujuan', 'Tautan tujuan atau ID formulir Meta', 'Brief visual', 'Disetujui oleh', 'Disetujui pada', 'Klaim dan sumbernya']);
  for (const v of d.variants) {
    put(a, [
      v.code, AD_STATUS[v.status] ?? v.status, AD_FORMAT[v.format] ?? v.format, v.headline, v.primaryText, v.description, AD_CTA[v.cta] ?? v.cta, AD_DESTINATION[v.destination] ?? v.destination,
      destinationOf(d, v), v.visualBrief, v.decidedBy ?? '', v.decidedAt ? wibDate(v.decidedAt) : '', v.claims.map(({ claim }) => `${claim.id} (${claim.sourceKind}: ${claim.sourceRef})`).join('; '),
    ]);
  }

  const p = wb.addWorksheet('Pemeriksaan');
  head(p, ['Kode variasi', 'Klaim disetujui dan berlaku', 'Tanpa kata terlarang', 'Angka dari klaim', 'Batas 40/500/30 karakter', 'Brief visual', 'Tujuan bisa dipakai']);
  for (const v of d.variants) {
    const x = checksOf(v);
    put(p, [v.code, pass(x.claims), pass(x.wording), pass(x.numbers), pass(x.limits), pass(x.brief), pass(x.destination)]);
  }
  p.addRow([]);
  put(p, ['Gerbang iklan saat berkas dibuat']);
  put(p, ['Pendapat hukum berlaku, atau risiko diterima pemilik', d.gate.legal ? 'Ya' : 'Belum']);
  put(p, ['Akun bisnis Meta tercatat', d.gate.meta ? 'Ya' : 'Belum']);
  put(p, ['Berkas ini tidak mengirim apa pun ke Meta. Pasang sendiri, lalu tandai di Tim AI.']);
  for (const ws of [k, a, p]) ws.columns.forEach((col) => (col.width = 28));
  return wb;
}
