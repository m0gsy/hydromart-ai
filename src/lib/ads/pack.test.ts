import ExcelJS from 'exceljs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { buildPackWorkbook, formUrl, type PackData, type PackVariant } from './pack';

const claim = { id: '00000000-0000-4000-8000-000000000001', text: 'Depot buka setiap hari pukul 07.00.', status: 'APPROVED' as const, validFrom: '2026-12-01', validTo: null, sourceKind: 'DOKUMEN', sourceRef: 'prospektus v3' };
const variant = (over: Record<string, unknown> = {}) =>
  ({
    id: '00000000-0000-4000-8000-0000000000b1',
    code: 'a-k7m2xq',
    status: 'APPROVED',
    format: 'GAMBAR',
    headline: 'Jadi calon mitra Hydromart',
    primaryText: 'Depot buka setiap hari pukul 07.00.',
    description: '',
    cta: 'DAFTAR',
    destination: 'FORMULIR',
    metaFormId: null,
    visualBrief: 'Foto depot. Gunakan foto asli dari tim; tanpa orang, depot, atau testimoni buatan AI.',
    planStart: '2026-12-10',
    planEnd: '2026-12-31',
    decidedBy: '00000000-0000-4000-8000-0000000000e1',
    decidedAt: new Date('2026-12-05T03:00:00Z'),
    claims: [{ claim }],
    ...over,
  }) as unknown as PackVariant;
const data = (variants: PackVariant[], over: Partial<PackData> = {}): PackData => ({
  campaign: { code: 'meta-des', name: '=HYPERLINK("x")', objective: 'Formulir daftar mitra', plannedStart: '2026-12-10', plannedEnd: null, budgetIdrPlanned: 1_000_000 },
  variants,
  base: 'https://ai.example.test',
  waNumber: null,
  gate: { legal: false, meta: true },
  now: new Date('2026-12-06T05:00:00Z'),
  ...over,
});
const load = async (d: PackData) => {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load((await (await buildPackWorkbook(d)).xlsx.writeBuffer()) as ArrayBuffer);
  return wb;
};
const cells = (ws: ExcelJS.Worksheet) => ws.getSheetValues().flatMap((r) => (Array.isArray(r) ? r.slice(1) : []));
const FORMULA_START = /^[=+@\t\r-]/;

describe('the export pack', () => {
  beforeEach(() => vi.stubEnv('LEAD_FORM_LEGAL_ENTITY_ID', '00000000-0000-4000-8000-000000000080'));

  it('has the three sheets, the campaign code as the Meta name, and the exact destination URL of a form ad', async () => {
    const wb = await load(data([variant()]));
    expect(wb.worksheets.map((w) => w.name)).toEqual(['Kampanye', 'Iklan', 'Pemeriksaan']);
    expect(wb.getWorksheet('Kampanye')!.getRow(2).getCell(2).value).toBe('meta-des');
    const ad = wb.getWorksheet('Iklan')!.getRow(2);
    expect(ad.getCell(1).value).toBe('a-k7m2xq');
    expect(ad.getCell(9).value).toBe('https://ai.example.test/daftar-mitra?src=meta-des&utm_content=a-k7m2xq&utm_medium=paid');
    expect(formUrl('https://ai.example.test', 'meta-des', 'a-k7m2xq')).toBe(ad.getCell(9).value);
    expect(ad.getCell(12).value).toBe('2026-12-05');
    expect(ad.getCell(13).value).toBe('00000000-0000-4000-8000-000000000001 (DOKUMEN: prospektus v3)');
  });

  it('says AI_WEB_URL is not set instead of a relative link', async () => {
    const wb = await load(data([variant()], { base: '' }));
    expect(wb.getWorksheet('Iklan')!.getRow(2).getCell(9).value).toBe('AI_WEB_URL belum diisi');
  });

  it('gives the Meta form id for a Meta form ad, the wa.me link for WhatsApp, and says when number 3 is not ready', async () => {
    const meta = await load(data([variant({ destination: 'FORMULIR_META', metaFormId: '123456789' })]));
    expect(meta.getWorksheet('Iklan')!.getRow(2).getCell(9).value).toBe('123456789');
    const wa = await load(data([variant({ destination: 'WHATSAPP' })], { waNumber: '6281234567890' }));
    expect(wa.getWorksheet('Iklan')!.getRow(2).getCell(9).value).toBe('https://wa.me/6281234567890');
    const none = await load(data([variant({ destination: 'WHATSAPP' })]));
    expect(none.getWorksheet('Iklan')!.getRow(2).getCell(9).value).toBe('Nomor WhatsApp 3 belum siap');
  });

  it('neutralises every cell that starts like a formula, in every sheet', async () => {
    const wb = await load(data([variant({ headline: '=SUM(1,1)', primaryText: '+cmd', description: '-x', visualBrief: '@a' })]));
    expect(wb.getWorksheet('Kampanye')!.getRow(3).getCell(2).value).toBe(`'=HYPERLINK("x")`);
    const ad = wb.getWorksheet('Iklan')!.getRow(2);
    expect([ad.getCell(4).value, ad.getCell(5).value, ad.getCell(6).value, ad.getCell(10).value]).toEqual([`'=SUM(1,1)`, `'+cmd`, `'-x`, `'@a`]);
    for (const ws of wb.worksheets) for (const v of cells(ws)) expect(typeof v === 'string' && FORMULA_START.test(v), String(v)).toBe(false);
  });

  it('lists the checks of every variant and the gate at export time', async () => {
    const wb = await load(data([variant(), variant({ code: 'a-x', primaryText: 'Untung 99 kali.' })]));
    const p = wb.getWorksheet('Pemeriksaan')!;
    expect([1, 2, 3, 4, 5, 6, 7].map((c) => p.getRow(2).getCell(c).value)).toEqual(['a-k7m2xq', 'Lolos', 'Lolos', 'Lolos', 'Lolos', 'Lolos', 'Lolos']);
    expect(p.getRow(3).getCell(4).value).toBe('Gagal'); // the number is in no claim
    const all = cells(p);
    expect(all).toContain('Belum');
    expect(all).toContain('Ya');
  });
});
