import ExcelJS from 'exceljs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const KID = '00000000-0000-4000-8000-0000000000a1';
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT ${to}`);
  },
}));
const session = vi.hoisted(() => vi.fn());
vi.mock('@/lib/auth/session', () => ({ requireSession: (...a: unknown[]) => session(...a) }));
const access = vi.hoisted(() => vi.fn());
vi.mock('@/lib/agents/access', () => ({ teamAccess: (...a: unknown[]) => access(...a) }));
const db = vi.hoisted(() => ({ adCampaign: { findUnique: vi.fn() }, adVariant: { findMany: vi.fn() }, adGate: { findUnique: vi.fn() } }));
vi.mock('@/lib/db', () => ({ prisma: db }));

import { GET } from './route';

const claim = { id: '00000000-0000-4000-8000-000000000001', text: 'Depot buka setiap hari pukul 07.00.', status: 'APPROVED', validFrom: '2026-12-01', validTo: null, sourceKind: 'DOKUMEN', sourceRef: 'prospektus v3' };
const variant = { code: 'a-k7m2xq', status: 'APPROVED', format: 'GAMBAR', headline: 'Jadi calon mitra', primaryText: 'Depot buka setiap hari pukul 07.00.', description: '', cta: 'DAFTAR', destination: 'FORMULIR', metaFormId: null, visualBrief: 'Foto. Gunakan foto asli dari tim; tanpa orang, depot, atau testimoni buatan AI.', planStart: '2026-12-10', planEnd: '2026-12-31', decidedBy: null, decidedAt: null, claims: [{ claim }] };
const get = (id = KID) => GET(new Request(`https://ai.example.test/iklan/${id}/paket`), { params: Promise.resolve({ id }) });

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('ADS_ENABLED', 'true');
  vi.stubEnv('AI_WEB_URL', 'https://ai.example.test/');
  session.mockResolvedValue({ sub: '00000000-0000-4000-8000-0000000000e1', role: 'FINANCE', token: 'jwt' });
  access.mockResolvedValue({ kind: 'ok', read: true, manage: false, stop: false, role: 'FINANCE' });
  db.adCampaign.findUnique.mockResolvedValue({ id: KID, code: 'meta-des', name: 'Meta Desember', objective: 'FORMULIR', plannedStart: null, plannedEnd: null, budgetIdrPlanned: null });
  db.adVariant.findMany.mockResolvedValue([variant]);
  db.adGate.findUnique.mockResolvedValue(null);
});

describe('GET /iklan/[id]/paket', () => {
  it('is 404 with ADS_ENABLED blank, before anything is read', async () => {
    vi.stubEnv('ADS_ENABLED', '');
    expect((await get()).status).toBe(404);
    expect(session).not.toHaveBeenCalled();
  });

  it('sends a person who is not signed in to the sign-in (the session helper redirects), and reads nothing', async () => {
    session.mockRejectedValue(new Error('REDIRECT /masuk?next=x'));
    await expect(get()).rejects.toThrow('REDIRECT /masuk');
    expect(db.adCampaign.findUnique).not.toHaveBeenCalled();
  });

  it('403 for a role without read, 503 while access cannot be read', async () => {
    access.mockResolvedValue({ kind: 'none' });
    expect((await get()).status).toBe(403);
    access.mockResolvedValue({ kind: 'unavailable' });
    expect((await get()).status).toBe(503);
    expect(db.adVariant.findMany).not.toHaveBeenCalled();
  });

  it('404 for a bad id, a missing campaign, or a campaign with nothing approved', async () => {
    expect((await get('nope')).status).toBe(404);
    db.adCampaign.findUnique.mockResolvedValue(null);
    expect((await get()).status).toBe(404);
    db.adCampaign.findUnique.mockResolvedValue({ id: KID, code: 'meta-des' });
    db.adVariant.findMany.mockResolvedValue([]);
    expect((await get()).status).toBe(404);
  });

  it('keeps only A-Z a-z 0-9 _ - in the quoted file name', async () => {
    db.adCampaign.findUnique.mockResolvedValue({ id: KID, code: 'meta.des"x', name: 'n', objective: 'FORMULIR', plannedStart: null, plannedEnd: null, budgetIdrPlanned: null });
    expect((await get()).headers.get('content-disposition')).toBe('attachment; filename="paket-iklan-meta-des-x.xlsx"');
  });

  it('200 with the xlsx headers, asks only for approved and live variants, and the file holds the exact URL', async () => {
    const r = await get();
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toBe('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    expect(r.headers.get('content-disposition')).toBe('attachment; filename="paket-iklan-meta-des.xlsx"');
    expect(r.headers.get('cache-control')).toBe('no-store');
    expect(db.adVariant.findMany.mock.calls[0]![0].where).toEqual({ campaignId: KID, status: { in: ['APPROVED', 'LIVE'] } });
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await r.arrayBuffer());
    expect(wb.getWorksheet('Iklan')!.getRow(2).getCell(9).value).toBe('https://ai.example.test/daftar-mitra?src=meta-des&utm_content=a-k7m2xq&utm_medium=paid');
  });
});
