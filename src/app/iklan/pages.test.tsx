// @vitest-environment jsdom
import axe from 'axe-core';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const ME = '11111111-1111-4111-8111-111111111111';
const ENTITY = '3f1e2d4c-8b7a-4f60-9e21-5c4b3a291807';
const KID = '00000000-0000-4000-8000-0000000000a1';

vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT ${to}`);
  },
  notFound: () => {
    throw new Error('NOT_FOUND');
  },
}));
vi.mock('@/lib/auth/session', () => ({ requireSession: vi.fn(async () => ({ sub: ME, role: 'MARKETING', depotId: null, exp: 0, token: 'jwt' })) }));
const team = vi.hoisted(() => vi.fn());
const crm = vi.hoisted(() => vi.fn());
vi.mock('@/lib/agents/access', () => ({ teamAccess: (...a: unknown[]) => team(...a) }));
vi.mock('@/lib/crm/access', () => ({ crmAccess: (...a: unknown[]) => crm(...a) }));
const db = vi.hoisted(() => ({ adCampaign: { findMany: vi.fn(), findUnique: vi.fn() }, adSpend: { findMany: vi.fn() }, referralCode: { findMany: vi.fn() }, prospect: { findMany: vi.fn() } }));
vi.mock('@/lib/db', () => ({ prisma: db }));
vi.mock('@/lib/legal-entity-scope', () => ({ withLegalEntities: (_db: unknown, _ids: unknown, work: (tx: unknown) => unknown) => work(db) }));
const report = vi.hoisted(() => ({ sourceReport: vi.fn(), codeCounts: vi.fn() }));
vi.mock('@/lib/attribution/report', () => report);

import IklanPage from './page';
import IklanBaruPage from './baru/page';
import KampanyePage from './[id]/page';
import SumberPage from '../calon-mitra/sumber/page';
import KodePage from '../calon-mitra/kode/page';

const AXE = { rules: { 'color-contrast': { enabled: false }, 'target-size': { enabled: false } } };
const MARKETING = { kind: 'ok', read: true, manage: false, stop: false, role: 'MARKETING' };
const FINANCE = { kind: 'ok', read: true, manage: false, stop: false, role: 'FINANCE' };
const FULL = { kind: 'full', settings: false, legalEntities: [{ id: ENTITY, name: 'PT Satu' }] };
const AGGREGATE = { kind: 'aggregate', legalEntities: [{ id: ENTITY, name: 'PT Satu' }] };
const q = (query: Record<string, string> = {}) => Promise.resolve(query);
const campaign = { id: KID, code: 'meta-nov', name: 'Meta November', objective: 'LEAD_ADS', status: 'LIVE', plannedStart: null, plannedEnd: null, budgetIdrPlanned: 5_000_000, note: null, createdBy: ME, createdAt: new Date() };
const row = (over = {}) => ({ key: 'campaign:x', label: 'Meta November (meta-nov)', leads: 10, warm: 4, qualified: 5, won: 1, spend: 2_000_000, perLead: 200_000, perQualified: 400_000, perWon: 2_000_000, small: false, ...over });

async function show(node: Promise<React.ReactNode>) {
  document.body.innerHTML = renderToStaticMarkup(<>{await node}</>);
  return document.body.textContent ?? '';
}

beforeEach(() => {
  vi.clearAllMocks();
  document.documentElement.lang = 'id';
  vi.stubEnv('ATTRIBUTION_ENABLED', 'true');
  team.mockResolvedValue(MARKETING);
  crm.mockResolvedValue(FULL);
  db.adCampaign.findMany.mockResolvedValue([campaign]);
  db.adCampaign.findUnique.mockResolvedValue(campaign);
  db.adSpend.findMany.mockResolvedValue([]);
  db.referralCode.findMany.mockResolvedValue([]);
  db.prospect.findMany.mockResolvedValue([]);
  report.sourceReport.mockResolvedValue([row(), row({ key: 'none:', label: 'Tanpa data sumber', spend: null, perLead: null, perQualified: null, perWon: null })]);
  report.codeCounts.mockResolvedValue(new Map());
});
afterEach(() => vi.unstubAllEnvs());

describe('every attribution screen is 404 while ATTRIBUTION_ENABLED is blank', () => {
  it.each([
    ['iklan', () => IklanPage({ searchParams: q() })],
    ['kampanye baru', () => IklanBaruPage({ searchParams: q() })],
    ['kampanye', () => KampanyePage({ params: Promise.resolve({ id: KID }), searchParams: q() })],
    ['sumber', () => SumberPage({ searchParams: q() })],
    ['kode', () => KodePage({ searchParams: q() })],
  ])('%s', async (_name, page) => {
    vi.stubEnv('ATTRIBUTION_ENABLED', '');
    await expect(page()).rejects.toThrow('NOT_FOUND');
  });
});

describe('/iklan', () => {
  it('lists the campaigns with the missing-cost chip for Marketing, and writes for Marketing only', async () => {
    const text = await show(IklanPage({ searchParams: q() }));
    expect(text).toContain('Meta November');
    expect(text).toContain('Biaya bulan lalu belum diisi');
    expect(text).toContain('Kampanye baru');
    expect((await axe.run(document.body, AXE)).violations).toEqual([]);
    team.mockResolvedValue(FINANCE);
    expect(await show(IklanPage({ searchParams: q() }))).not.toContain('Kampanye baru');
  });
  it('shows the chip nowhere when the cost of last month is in', async () => {
    db.adSpend.findMany.mockResolvedValue([{ campaignId: KID }]);
    expect(await show(IklanPage({ searchParams: q() }))).not.toContain('Biaya bulan lalu belum diisi');
  });
  it('shows the existing gate to someone with no Tim AI access', async () => {
    team.mockResolvedValue({ kind: 'none' });
    expect(await show(IklanPage({ searchParams: q() }))).toContain('belum punya akses');
  });
  it('the form page is read-only for a role that may not write', async () => {
    expect(await show(IklanBaruPage({ searchParams: q() }))).toContain('Simpan kampanye');
    team.mockResolvedValue(FINANCE);
    expect(await show(IklanBaruPage({ searchParams: q() }))).toContain('hanya boleh membaca');
  });
  it('one campaign: the code, the spend form for the CRM holder and none for others', async () => {
    const text = await show(KampanyePage({ params: Promise.resolve({ id: KID }), searchParams: q() }));
    expect(text).toContain('meta-nov');
    expect(text).toContain('Simpan biaya');
    expect((await axe.run(document.body, AXE)).violations).toEqual([]);
    crm.mockResolvedValue(AGGREGATE);
    const read = await show(KampanyePage({ params: Promise.resolve({ id: KID }), searchParams: q() }));
    expect(read).not.toContain('Simpan biaya');
  });
  it('one campaign: says what the agent writes every Monday, only while the ads feature is on', async () => {
    const page = () => show(KampanyePage({ params: Promise.resolve({ id: KID }), searchParams: q() }));
    expect(await page()).not.toContain('Setiap Senin agen Iklan');
    vi.stubEnv('ADS_ENABLED', 'true');
    Object.assign(db, { adVariant: { findMany: vi.fn(async () => []) } });
    expect(await page()).toContain('Setiap Senin agen Iklan menulis 3 variasi baru');
  });
});

describe('/calon-mitra/sumber', () => {
  it('shows the cohort with cost per calon mitra, qualified and won, and the definitions', async () => {
    const text = await show(SumberPage({ searchParams: q() }));
    expect(text).toContain('Meta November (meta-nov)');
    expect(text).toContain('Tanpa data sumber');
    expect(text).toContain('Per berkualitas');
    expect(text).toContain('masih bisa bertambah');
    expect((await axe.run(document.body, AXE)).violations).toEqual([]);
  });
  it('asks the report for the chosen month only when it is one of the twelve offered', async () => {
    await show(SumberPage({ searchParams: q({ bulan: '1999-01' }) }));
    expect(report.sourceReport.mock.calls[0]![2]).toMatch(/^[0-9]{4}-[0-9]{2}$/);
    expect(report.sourceReport.mock.calls[0]![2]).not.toBe('1999-01');
  });
  it('aggregate access gets the masked report; no access sees the gate', async () => {
    crm.mockResolvedValue(AGGREGATE);
    await show(SumberPage({ searchParams: q() }));
    expect(report.sourceReport.mock.calls[0]![3]).toEqual({ mask: true });
    report.sourceReport.mockClear();
    crm.mockResolvedValue({ kind: 'none', reason: 'no-capability' });
    expect(await show(SumberPage({ searchParams: q() }))).toContain('belum punya akses');
    expect(report.sourceReport).not.toHaveBeenCalled();
  });
});

describe('/calon-mitra/kode', () => {
  it('lets the CRM holder issue a code, says there is no reward, and lists a code with its counts', async () => {
    db.referralCode.findMany.mockResolvedValue([{ id: 'c1', code: 'ab2cde', holderKind: 'STAFF', holderLabel: 'Sales Bekasi', status: 'ACTIVE', issuedAt: new Date() }]);
    report.codeCounts.mockResolvedValue(new Map([['c1', { leads: 3, qualified: 2, won: 1 }]]));
    vi.stubEnv('AI_WEB_URL', 'https://ai.example');
    const text = await show(KodePage({ searchParams: q() }));
    expect(text).toContain('Terbitkan');
    expect(text).toContain('Belum ada imbalan');
    expect(text).toContain('ref-ab2cde');
    expect(text).toContain('https://ai.example/daftar-mitra?ref=ab2cde');
    expect(text).toContain('Calon mitra 3 · berkualitas 2 · menang 1');
    expect((await axe.run(document.body, AXE)).violations).toEqual([]);
  });
  it('is not open to aggregate access', async () => {
    crm.mockResolvedValue(AGGREGATE);
    const text = await show(KodePage({ searchParams: q() }));
    expect(text).not.toContain('Terbitkan');
    expect(db.referralCode.findMany).not.toHaveBeenCalled();
  });
});
