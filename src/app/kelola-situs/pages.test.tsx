// @vitest-environment jsdom
import axe from 'axe-core';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const ME = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const VID = '55555555-5555-4555-8555-555555555555';
const CID = '33333333-3333-4333-8333-333333333333';

vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT ${to}`);
  },
  notFound: () => {
    throw new Error('NOT_FOUND');
  },
}));
vi.mock('@/lib/auth/session', () => ({ requireSession: vi.fn(async () => ({ sub: ME, role: 'MARKETING', depotId: null, exp: 0, token: 'jwt' })) }));
const access = vi.hoisted(() => vi.fn());
vi.mock('@/lib/agents/access', () => ({ teamAccess: (...a: unknown[]) => access(...a) }));
const db = vi.hoisted(() => ({
  sitePage: { findMany: vi.fn() },
  sitePageVersion: { findMany: vi.fn(), findFirst: vi.fn() },
  claim: { findMany: vi.fn() },
  siteDailyHit: { groupBy: vi.fn() },
  $queryRaw: vi.fn(async () => []),
}));
vi.mock('@/lib/db', () => ({ prisma: db }));

import KelolaSitusPage from './page';
import KelolaSitusSlugPage from './[slug]/page';
import StatistikSitusPage from './statistik/page';
import { GET as preview } from './[slug]/pratinjau/route';

const AXE = { rules: { 'color-contrast': { enabled: false }, 'target-size': { enabled: false } } };
const MARKETING = { kind: 'ok', read: true, manage: false, stop: false, role: 'MARKETING' };
const DIREKSI = { kind: 'ok', read: true, manage: true, stop: true, role: 'DIREKTUR' };
const q = (query: Record<string, string> = {}) => Promise.resolve(query);
const params = (slug: string) => Promise.resolve({ slug });

async function show(node: Promise<React.ReactNode>) {
  document.body.innerHTML = renderToStaticMarkup(<>{await node}</>);
  return document.body.textContent ?? '';
}
const claimRow = (over: Record<string, unknown> = {}) => ({
  id: CID,
  text: 'Depot buka setiap hari.',
  category: 'PRODUK',
  figureKey: null,
  validFrom: '2026-01-01',
  validTo: null,
  status: 'APPROVED',
  sourceKind: 'DOKUMEN',
  sourceRef: 'SOP',
  prospectusVersion: null,
  legalItems: [],
  siteRisk: [],
  approvedAt: new Date('2026-12-01T00:00:00Z'),
  ...over,
});
const version = (over: Record<string, unknown> = {}) => ({
  id: VID,
  pageId: 'p1',
  number: 2,
  title: 'Peluang dan paket',
  metaTitle: 'Peluang',
  metaDescription: 'Paket kemitraan.',
  blocks: [
    { type: 'PARAGRAPH', text: 'Paket untuk calon mitra.' },
    { type: 'FIGURE', figureKey: 'paket.owner.modal' },
    { type: 'CLAIM', claimId: CID },
  ],
  status: 'DRAFT',
  createdBy: OTHER,
  lastEditedBy: OTHER,
  submittedBy: null,
  submittedAt: null,
  decidedBy: null,
  decidedAt: null,
  rejectNote: null,
  liveFrom: null,
  retiredAt: null,
  retiredNote: null,
  createdAt: new Date('2026-12-01T00:00:00Z'),
  claims: [],
  ...over,
});
const noAxeViolations = async () => {
  document.querySelector('iframe')?.remove(); // axe cannot enter a frame in jsdom; the frame has its title asserted where it is shown
  const r = await axe.run(document.body, AXE);
  expect(r.violations.map((v) => v.id)).toEqual([]);
};

beforeEach(() => {
  vi.clearAllMocks();
  access.mockResolvedValue(MARKETING);
  db.claim.findMany.mockResolvedValue([claimRow()]);
});

describe('/kelola-situs', () => {
  it('lists the six pages with their state, the live version and the review flag', async () => {
    db.sitePage.findMany.mockResolvedValue([
      { slug: 'peluang', versions: [{ id: VID, number: 2, status: 'DRAFT', liveFrom: null, claims: [] }, { id: 'v1', number: 1, status: 'LIVE', liveFrom: new Date('2026-12-02T03:00:00Z'), claims: [{ claimId: CID }] }] },
    ]);
    db.claim.findMany.mockResolvedValue([]); // the live version's claim is no longer valid
    const text = await show(KelolaSitusPage({ searchParams: q() }));
    for (const nav of ['Beranda', 'Tentang Indowater', 'Peluang & Paket', 'FAQ', 'Konsultasi', 'Tentang Kelola']) expect(text).toContain(nav);
    expect(text).toContain('Draf');
    expect(text).toContain('Tayang: versi 1');
    expect(text).toContain('Perlu ditinjau');
    expect(text).toContain('Belum ada versi');
    await noAxeViolations();
  });

  it('offers a new version only when the newest one is finished, and only to a writer', async () => {
    db.sitePage.findMany.mockResolvedValue([{ slug: 'faq', versions: [{ id: 'v1', number: 1, status: 'RETIRED', liveFrom: null, claims: [] }] }]);
    expect(await show(KelolaSitusPage({ searchParams: q() }))).toContain('Buat versi baru');
    access.mockResolvedValue({ ...MARKETING, role: 'FINANCE' });
    expect(await show(KelolaSitusPage({ searchParams: q() }))).not.toContain('Buat versi baru');
  });

  it('shows a person without access the gate and no page data', async () => {
    access.mockResolvedValue({ kind: 'none' });
    const text = await show(KelolaSitusPage({ searchParams: q() }));
    expect(text).toContain('Anda belum punya akses ke Tim AI.');
    expect(db.sitePage.findMany).not.toHaveBeenCalled();
  });

  it('shows the code of the last action only from the fixed table', async () => {
    db.sitePage.findMany.mockResolvedValue([]);
    expect(await show(KelolaSitusPage({ searchParams: q({ e: 'FIGURE_UNRESOLVED' }) }))).toContain('belum punya klaim yang disetujui');
    expect(await show(KelolaSitusPage({ searchParams: q({ e: '<script>' }) }))).not.toContain('<script>');
  });
});

describe('/kelola-situs/[slug]', () => {
  it('shows the editor of a draft with the figure blocker, the claim pickers and the row buttons', async () => {
    db.sitePageVersion.findMany.mockResolvedValue([version()]);
    const text = await show(KelolaSitusSlugPage({ params: params('peluang'), searchParams: q() }));
    expect(text).toContain('Ubah halaman');
    expect(text).toContain('Penghalang: angka resmi paket.owner.modal belum punya klaim');
    expect(document.querySelector('iframe')?.getAttribute('title')).toBe('Pratinjau Peluang & Paket, versi 2');
    expect(document.querySelector('iframe')?.getAttribute('src')).toBe(`/kelola-situs/peluang/pratinjau?versi=${VID}`);
    expect(document.querySelector('select[name="b2_claim"]')).not.toBeNull();
    expect(document.querySelector('button[value="up:1"]')).not.toBeNull();
    expect(document.querySelector('button[value="ajukan"]')).not.toBeNull();
    expect(document.querySelector('input[name="n"]')?.getAttribute('value')).toBe('3');
    await noAxeViolations();
  });

  it('clears the blocker once an approved claim holds the figure key, and offers its legal chip', async () => {
    db.sitePageVersion.findMany.mockResolvedValue([version()]);
    db.claim.findMany.mockResolvedValue([claimRow(), claimRow({ id: '66666666-6666-4666-8666-666666666666', text: 'Modal Rp 150 juta.', category: 'KEUANGAN', figureKey: 'paket.owner.modal' })]);
    const text = await show(KelolaSitusSlugPage({ params: params('peluang'), searchParams: q() }));
    expect(text).not.toContain('Penghalang');
    expect(text).toContain('Belum ditinjau hukum');
  });

  it('gives a pending version to a second manager with Setujui and Tolak, and the writer only the wait', async () => {
    const pending = version({ status: 'PENDING', submittedBy: OTHER, submittedAt: new Date('2026-12-02T00:00:00Z'), blocks: [{ type: 'PARAGRAPH', text: 'Halo calon mitra.' }] });
    db.sitePageVersion.findMany.mockResolvedValue([pending]);
    access.mockResolvedValue(DIREKSI);
    const text = await show(KelolaSitusSlugPage({ params: params('peluang'), searchParams: q() }));
    expect(text).toContain('Setujui');
    expect(text).toContain('Tolak');
    expect(text).toContain('blok isi di versi ini tidak mengubah halaman publik');
    expect(document.querySelector('input[name="v"]')?.getAttribute('value')).toMatch(/^[0-9a-f]{16}$/);
    db.sitePageVersion.findMany.mockResolvedValue([{ ...pending, createdBy: ME }]);
    const own = await show(KelolaSitusSlugPage({ params: params('peluang'), searchParams: q() }));
    expect(own).toContain('orang lain yang menyetujuinya');
    expect(own).not.toContain('Setujui');
    await noAxeViolations();
  });

  it('offers Tayangkan on an approved version and Tarik on a live one, to managers only, and the changes since live', async () => {
    const live = version({ id: 'v1', number: 1, status: 'LIVE', blocks: [{ type: 'PARAGRAPH', text: 'Lama.' }], liveFrom: new Date('2026-12-02T00:00:00Z') });
    const approved = version({ status: 'APPROVED', blocks: [{ type: 'PARAGRAPH', text: 'Baru.' }], title: 'Judul baru' });
    db.sitePageVersion.findMany.mockResolvedValue([approved, live]);
    access.mockResolvedValue(DIREKSI);
    const text = await show(KelolaSitusSlugPage({ params: params('peluang'), searchParams: q() }));
    expect(text).toContain('Tayangkan');
    expect(text).toContain('Perubahan dari versi yang tayang');
    expect(text).toContain('Judul berubah.');
    expect(text).toContain('Blok 1 berubah.');
    expect(await show(KelolaSitusSlugPage({ params: params('peluang'), searchParams: q({ versi: 'v1' }) }))).not.toContain('Tarik dari situs'); // 'v1' is not a uuid: newest shown
    db.sitePageVersion.findMany.mockResolvedValue([{ ...live, id: VID }]);
    expect(await show(KelolaSitusSlugPage({ params: params('peluang'), searchParams: q() }))).toContain('Tarik dari situs');
    access.mockResolvedValue(MARKETING);
    expect(await show(KelolaSitusSlugPage({ params: params('peluang'), searchParams: q() }))).not.toContain('Tarik dari situs');
  });

  it('is not found for a slug that is not one of the six pages', async () => {
    await expect(KelolaSitusSlugPage({ params: params('blog'), searchParams: q() })).rejects.toThrow('NOT_FOUND');
  });
});

describe('/kelola-situs/[slug]/pratinjau', () => {
  const get = (slug = 'peluang', versi = VID) => preview(new Request(`http://x/kelola-situs/${slug}/pratinjau?versi=${versi}`), { params: params(slug) });

  it('renders the page of the code under the title of the version, framed only by this origin, never indexed or cached', async () => {
    db.sitePageVersion.findFirst.mockResolvedValue(version({ metaTitle: 'Judul draf', blocks: [{ type: 'PARAGRAPH', text: 'Halo calon mitra.' }] }));
    const res = await get();
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('<title>Judul draf</title>');
    expect(html).toContain('<h1>Peluang dan paket kemitraan</h1>');
    expect(html).not.toContain('Halo calon mitra.');
    expect(res.headers.get('content-security-policy')).toContain("frame-ancestors 'self'");
    expect(res.headers.get('x-frame-options')).toBe('SAMEORIGIN');
    expect(res.headers.get('x-robots-tag')).toContain('noindex');
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('is closed to someone without access, and is 404 for a bad version id or an unknown version', async () => {
    access.mockResolvedValue({ kind: 'none' });
    const denied = await get();
    expect(denied.status).toBe(403);
    expect(denied.headers.get('x-content-type-options')).toBe('nosniff');
    expect(denied.headers.get('content-security-policy')).toBe("frame-ancestors 'self'");
    access.mockResolvedValue({ kind: 'ok', read: true, manage: false, stop: false, role: 'FINANCE' }); // may read Tim AI, may not see unapproved text
    expect((await get()).status).toBe(403);
    access.mockResolvedValue(MARKETING);
    expect((await get('peluang', 'x')).status).toBe(404);
    db.sitePageVersion.findFirst.mockResolvedValue(null);
    expect((await get()).status).toBe(404);
  });
});

describe('/kelola-situs/statistik', () => {
  it('shows 30 days of counts per page with totals and the no-cookie note, from the aggregates only', async () => {
    db.siteDailyHit.groupBy.mockResolvedValue([
      { path: '/', kind: 'VIEW', _sum: { hits: 40 } },
      { path: '/konsultasi', kind: 'VIEW', _sum: { hits: 12 } },
      { path: '/konsultasi', kind: 'WA_CLICK', _sum: { hits: 3 } },
      { path: '/konsultasi', kind: 'FORM_SENT', _sum: { hits: 2 } },
    ]);
    const text = await show(StatistikSitusPage());
    expect(text).toContain('30 hari terakhir');
    expect(text).toContain('Tanpa cookie, tanpa pengunjung unik');
    for (const nav of ['Beranda', 'Konsultasi', 'Tentang Kelola']) expect(text).toContain(nav);
    expect(text).toContain('Jumlah5232'); // views 52, WhatsApp 3, forms 2
    const call = db.siteDailyHit.groupBy.mock.calls[0]![0] as { by: string[]; where: { day: { gte: string } } };
    expect(call.by).toEqual(['path', 'kind']);
    expect(call.where.day.gte).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    await noAxeViolations();
  });

  it('shows a person without access the gate and reads nothing', async () => {
    access.mockResolvedValue({ kind: 'none' });
    expect(await show(StatistikSitusPage())).toContain('Anda belum punya akses ke Tim AI.');
    expect(db.siteDailyHit.groupBy).not.toHaveBeenCalled();
  });
});
