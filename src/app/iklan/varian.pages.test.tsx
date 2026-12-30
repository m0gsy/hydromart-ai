// @vitest-environment jsdom
import axe from 'axe-core';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const ME = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const KID = '00000000-0000-4000-8000-0000000000a1';
const VID = '00000000-0000-4000-8000-0000000000b1';
const CID = '00000000-0000-4000-8000-0000000000c1';

vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT ${to}`);
  },
  notFound: () => {
    throw new Error('NOT_FOUND');
  },
}));
const session = vi.hoisted(() => vi.fn());
vi.mock('@/lib/auth/session', () => ({ requireSession: (...a: unknown[]) => session(...a) }));
const team = vi.hoisted(() => vi.fn());
vi.mock('@/lib/agents/access', () => ({ teamAccess: (...a: unknown[]) => team(...a) }));
const db = vi.hoisted(() => ({
  adCampaign: { findUnique: vi.fn(), findMany: vi.fn() },
  adVariant: { findUnique: vi.fn(), findMany: vi.fn() },
  adGate: { findUnique: vi.fn() },
  adGateEvent: { findMany: vi.fn() },
  claim: { findMany: vi.fn() },
  legalReview: { findMany: vi.fn() },
}));
vi.mock('@/lib/db', () => ({ prisma: db }));

import GerbangPage from './gerbang/page';
import VariasiAgenPage from './[id]/varian/agen/page';
import VariasiBaruPage from './[id]/varian/baru/page';
import VariasiPage from './[id]/varian/[vid]/page';

const AXE = { rules: { 'color-contrast': { enabled: false }, 'target-size': { enabled: false } } };
const MARKETING = { kind: 'ok', read: true, manage: false, stop: false, role: 'MARKETING' };
const DIREKSI = { kind: 'ok', read: true, manage: true, stop: true, role: 'DIREKTUR' };
const FINANCE = { kind: 'ok', read: true, manage: false, stop: false, role: 'FINANCE' };
const q = (query: Record<string, string> = {}) => Promise.resolve(query);
const params = { params: Promise.resolve({ id: KID, vid: VID }), searchParams: q() };
const claim = { id: CID, text: 'Depot buka setiap hari pukul 07.00.', status: 'APPROVED', validFrom: '2026-12-01', validTo: null };
const variant = (over: Record<string, unknown> = {}) => ({
  id: VID,
  campaignId: KID,
  campaign: { id: KID, name: 'Meta November', code: 'meta-nov' },
  code: 'a-k7m2xq',
  format: 'GAMBAR',
  headline: 'Jadi calon mitra',
  primaryText: 'Depot buka setiap hari pukul 07.00.',
  description: '',
  cta: 'DAFTAR',
  destination: 'WHATSAPP',
  metaFormId: null,
  visualBrief: 'Foto depot. Gunakan foto asli dari tim; tanpa orang, depot, atau testimoni buatan AI.',
  planStart: '2026-12-10',
  planEnd: '2026-12-31',
  status: 'DRAFT',
  author: 'PERSON',
  model: null,
  createdBy: OTHER,
  createdAt: new Date('2026-12-01T03:00:00Z'),
  submittedAt: null,
  submittedBy: null,
  lastEditedBy: OTHER,
  decidedBy: null,
  decidedAt: null,
  rejectNote: null,
  liveOn: null,
  metaAdId: null,
  endedOn: null,
  claims: [{ claim }],
  ...over,
});
const GATE_OPEN = { id: 1, legalReviewId: 'r1', metaAccountRef: '1234567890', metaVerifiedOn: '2026-12-01', legalReview: { validUntil: null, reviewerName: 'Pak Hukum', reviewerOrg: 'Kantor X', docRef: 'Opini 12', reviewedOn: '2026-11-30' } };

async function show(node: Promise<React.ReactNode>) {
  document.body.innerHTML = renderToStaticMarkup(<>{await node}</>);
  return document.body.textContent ?? '';
}

beforeEach(() => {
  vi.clearAllMocks();
  document.documentElement.lang = 'id';
  vi.stubEnv('ADS_ENABLED', 'true');
  session.mockResolvedValue({ sub: ME, role: 'MARKETING', depotId: null, exp: 0, token: 'jwt' });
  team.mockResolvedValue(MARKETING);
  db.adCampaign.findUnique.mockResolvedValue({ id: KID, name: 'Meta November' });
  db.adVariant.findUnique.mockResolvedValue(variant());
  db.adGate.findUnique.mockResolvedValue({ id: 1, legalReviewId: null, metaAccountRef: null, legalReview: null });
  db.adGateEvent.findMany.mockResolvedValue([]);
  db.claim.findMany.mockResolvedValue([claim]);
  db.legalReview.findMany.mockResolvedValue([{ id: 'r1', reviewedOn: '2026-11-30', reviewerName: 'Pak Hukum', docRef: 'Opini 12' }]);
});
afterEach(() => vi.unstubAllEnvs());

describe('every ad screen is 404 while ADS_ENABLED is blank', () => {
  it.each([
    ['varian baru', () => VariasiBaruPage(params)],
    ['varian agen', () => VariasiAgenPage(params)],
    ['varian', () => VariasiPage(params)],
    ['gerbang', () => GerbangPage({ searchParams: q() })],
  ])('%s', async (_name, page) => {
    vi.stubEnv('ADS_ENABLED', '');
    await expect(page()).rejects.toThrow('NOT_FOUND');
  });
});

describe('/iklan/[id]/varian/baru', () => {
  it('shows the fields and the approved claims to Marketing, and is read-only for Finance', async () => {
    const text = await show(VariasiBaruPage(params));
    expect(text).toContain('Simpan draf');
    expect(text).toContain('Depot buka setiap hari pukul 07.00.');
    expect((await axe.run(document.body, AXE)).violations).toEqual([]);
    team.mockResolvedValue(FINANCE);
    expect(await show(VariasiBaruPage(params))).toContain('hanya boleh membaca');
  });
});

describe('/iklan/[id]/varian/agen', () => {
  it('shows the ask form and the approved claims to Marketing, and is read-only for Finance', async () => {
    const text = await show(VariasiAgenPage(params));
    expect(text).toContain('Buat draf');
    expect(text).toContain('Jumlah variasi');
    expect(text).toContain('Depot buka setiap hari pukul 07.00.');
    expect((await axe.run(document.body, AXE)).violations).toEqual([]);
    team.mockResolvedValue(FINANCE);
    expect(await show(VariasiAgenPage(params))).toContain('hanya boleh membaca');
  });
});

describe('/iklan/[id]/varian/[vid]', () => {
  it('a draft: Marketing edits and submits, the checks show, the gate chip is not shown yet', async () => {
    const text = await show(VariasiPage(params));
    expect(text).toContain('Ubah variasi');
    expect(text).toContain('Ajukan');
    expect(text).toContain('Pemeriksaan otomatis');
    expect((await axe.run(document.body, AXE)).violations).toEqual([]);
  });

  it('a pending ad: the writer cannot approve their own, a second manager can when every check passes', async () => {
    vi.stubEnv('WA3_ENABLED', '');
    db.adVariant.findUnique.mockResolvedValue(variant({ status: 'PENDING', submittedAt: new Date(), submittedBy: OTHER }));
    team.mockResolvedValue(DIREKSI);
    // Number 3 is not ready, so the destination check fails and "Setujui" is not offered.
    const blocked = await show(VariasiPage(params));
    expect(blocked).toContain('belum bisa disetujui');
    expect(blocked).toContain('Menunggu gerbang iklan');
    expect(blocked).toContain('Tolak');
    db.adVariant.findUnique.mockResolvedValue(variant({ status: 'PENDING', submittedAt: new Date(), submittedBy: OTHER, createdBy: ME }));
    expect(await show(VariasiPage(params))).toContain('orang lain yang menyetujuinya');
  });

  it('a variant the agent submitted says so, and any manager may decide it', async () => {
    db.adVariant.findUnique.mockResolvedValue(variant({ status: 'PENDING', author: 'AGENT_TEMPLATE', createdBy: null, lastEditedBy: null, submittedAt: new Date(), submittedBy: null }));
    team.mockResolvedValue(DIREKSI);
    const text = await show(VariasiPage(params));
    expect(text).toContain('oleh agen Iklan');
    expect(text).toContain('Tolak');
    expect(text).not.toContain('orang lain yang menyetujuinya');
    expect(text).not.toContain('oleh null');
  });

  it('an approved ad: "Tandai tayang" only with the gate open', async () => {
    db.adVariant.findUnique.mockResolvedValue(variant({ status: 'APPROVED', decidedBy: ME, decidedAt: new Date() }));
    const closed = await show(VariasiPage(params));
    expect(closed).toContain('Belum bisa ditandai tayang');
    expect(closed).not.toContain('Tandai sudah tayang');
    expect(closed).toContain('Menunggu gerbang iklan');
    db.adGate.findUnique.mockResolvedValue(GATE_OPEN);
    const open = await show(VariasiPage(params));
    expect(open).toContain('Tandai sudah tayang');
    expect(open).toContain('Tandai selesai');
    expect(open).not.toContain('Menunggu gerbang iklan');
  });

  it('a live ad whose claim was withdrawn says to stop it in Meta', async () => {
    db.adGate.findUnique.mockResolvedValue(GATE_OPEN);
    db.adVariant.findUnique.mockResolvedValue(variant({ status: 'LIVE', decidedBy: ME, liveOn: '2026-12-11', claims: [{ claim: { ...claim, status: 'WITHDRAWN' } }] }));
    expect(await show(VariasiPage(params))).toContain('Hentikan iklan ini di Meta');
  });

  it('is 404 for a variant of another campaign', async () => {
    db.adVariant.findUnique.mockResolvedValue(variant({ campaignId: CID }));
    await expect(VariasiPage(params)).rejects.toThrow('NOT_FOUND');
  });
});

describe('/iklan/gerbang risiko diterima', () => {
  const OWNER = { ...DIREKSI, role: 'SUPER_ADMIN' };
  it('shows the exact statement, the checkbox and the button to SUPER_ADMIN only', async () => {
    team.mockResolvedValue(OWNER);
    const text = await show(GerbangPage({ searchParams: q() }));
    expect(text).toContain('Saya, pemilik HYDROMART, menerima risiko hukum menayangkan iklan kemitraan tanpa pendapat tertulis pengacara, termasuk untuk klaim di dalam iklan yang belum ditinjau pengacara. Klaim keuntungan atau hasil usaha, dan klaim yang berupa asumsi HQ, tetap harus lolos tinjauan pengacara. Setiap iklan tetap memakai klaim yang disetujui dan persetujuan orang kedua.');
    expect(text).toContain('Saya setuju');
    expect(text).toContain('Catat risiko diterima');
    expect(document.querySelector('input[type=checkbox][name=setuju][required]')).not.toBeNull();
    expect(text).not.toContain('Cabut');
    expect((await axe.run(document.body, AXE)).violations).toEqual([]);
    team.mockResolvedValue(DIREKSI);
    const manager = await show(GerbangPage({ searchParams: q() }));
    expect(manager).toContain('Hanya SUPER_ADMIN');
    expect(manager).not.toContain('Catat risiko diterima');
  });

  it('shows who and when once recorded, with Cabut for the owner and read-only for others', async () => {
    db.adGate.findUnique.mockResolvedValue({ ...GATE_OPEN, riskAcceptedBy: OTHER, riskAcceptedAt: new Date('2026-12-08T03:00:00Z'), riskStatementVersion: '2026-12-30' });
    team.mockResolvedValue(OWNER);
    const text = await show(GerbangPage({ searchParams: q() }));
    expect(text).toContain('Tercatat: oleh 22222222');
    expect(text).toContain('10.00 WIB');
    expect(text).toContain('Cabut');
    expect(text).not.toContain('Catat risiko diterima');
    team.mockResolvedValue(MARKETING);
    const read = await show(GerbangPage({ searchParams: q() }));
    expect(read).toContain('Tercatat: oleh');
    expect(read).not.toContain('Cabut');
  });
});

describe('/iklan/gerbang', () => {
  it('shows an empty gate to a reader and the forms to a manager', async () => {
    const read = await show(GerbangPage({ searchParams: q() }));
    expect(read).toContain('Belum dicatat');
    expect(read).not.toContain('Catat pendapat hukum');
    team.mockResolvedValue(DIREKSI);
    const manage = await show(GerbangPage({ searchParams: q() }));
    expect(manage).toContain('Catat pendapat hukum');
    expect(manage).toContain('Catat akun Meta');
    expect((await axe.run(document.body, AXE)).violations).toEqual([]);
  });

  it('shows the recorded opinion and account, with the history', async () => {
    db.adGate.findUnique.mockResolvedValue(GATE_OPEN);
    db.adGateEvent.findMany.mockResolvedValue([{ id: 'e1', kind: 'META_SET', by: OTHER, at: new Date('2026-12-01T03:00:00Z'), detail: 'account=1234567890' }]);
    team.mockResolvedValue(DIREKSI);
    const text = await show(GerbangPage({ searchParams: q() }));
    expect(text).toContain('Pak Hukum');
    expect(text).toContain('1234567890');
    expect(text).toContain('Akun bisnis Meta dicatat');
    expect(text).toContain('Cabut akun Meta');
  });
});
