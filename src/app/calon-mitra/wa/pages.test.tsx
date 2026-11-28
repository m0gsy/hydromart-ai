// @vitest-environment jsdom
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const ME = '11111111-1111-4111-8111-111111111111';
const CHAT = '5a5a5a5a-5a5a-4a5a-8a5a-5a5a5a5a5a5a';
const PROSPECT = '6b6b6b6b-6b6b-4b6b-8b6b-6b6b6b6b6b6b';
const ENTITY = '3f1e2d4c-8b7a-4f60-9e21-5c4b3a291807';
const CS_ENTITY = '4a2e3d5c-9c8b-4e71-8f32-6d5c4b3a2918';
const PHONE = '6281234567890';
const NOW = new Date('2026-12-01T03:00:00Z');

vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT ${to}`);
  },
  notFound: () => {
    throw new Error('NOT_FOUND');
  },
}));
vi.mock('@/lib/auth/session', () => ({ requireSession: vi.fn(async () => ({ sub: ME, role: 'MARKETING', depotId: null, exp: 0, token: 'jwt' })) }));
vi.mock('@/lib/db', () => ({ prisma: {} }));
const access = vi.hoisted(() => vi.fn());
vi.mock('@/lib/crm/access', async (orig) => ({ ...(await orig<typeof import('@/lib/crm/access')>()), crmAccess: (...a: unknown[]) => access(...a) }));
vi.mock('@/lib/crm/pics', async (orig) => ({ ...(await orig<typeof import('@/lib/crm/pics')>()), picCandidates: vi.fn(async () => [{ id: ME, fullName: 'Ani' }]) }));
const m = vi.hoisted(() => ({ listSales: vi.fn(), salesCounts: vi.fn(), chatFacts: vi.fn(), loadSequenceCaps: vi.fn(), approvedTemplates: vi.fn(), openThread: vi.fn(), revealPhone: vi.fn(), loadSettings: vi.fn() }));
vi.mock('@/lib/wa/sales/inbox', async (orig) => ({ ...(await orig<typeof import('@/lib/wa/sales/inbox')>()), listSales: m.listSales, salesCounts: m.salesCounts, chatFacts: m.chatFacts, loadSequenceCaps: m.loadSequenceCaps, approvedTemplates: m.approvedTemplates }));
vi.mock('@/lib/wa/cs', async (orig) => ({ ...(await orig<typeof import('@/lib/wa/cs')>()), openThread: m.openThread, revealPhone: m.revealPhone, loadSettings: m.loadSettings }));

import SalesInboxPage from './page';
import SalesThreadPage from './[id]/page';
import { waCapsCard } from './caps-card';

const READY = {
  WA3_ENABLED: 'true',
  WA3_ACCESS_TOKEN: 'A'.repeat(40),
  WA3_APP_SECRET: 's'.repeat(40),
  WA3_VERIFY_TOKEN: 'v'.repeat(40),
  WA3_PHONE_NUMBER_ID: '888999000',
  WA3_WABA_ID: '300400500',
  WA3_GRAPH_VERSION: 'v21.0',
  WA3_LEGAL_ENTITY_ID: ENTITY,
};
const full = (over = {}) => ({ kind: 'full', settings: false, legalEntities: [{ id: ENTITY, name: 'PT Hydromart Kelola Profesional' }], ...over });
const q = (query: Record<string, string> = {}) => Promise.resolve(query);
async function show(node: Promise<React.ReactNode>) {
  document.body.innerHTML = renderToStaticMarkup(<>{await node}</>);
  return document.body.textContent ?? '';
}
const row = (over = {}) => ({
  id: CHAT, phone: PHONE, profileName: 'Budi Santoso', prospectId: PROSPECT, prospectName: 'Budi Santoso', state: 'WAITING_CS', waitMinutes: 45, level: 'YELLOW', windowUntil: new Date(Date.now() + 2.5 * 3_600_000),
  unread: 2, assignedName: null, assignedTo: null, lastMessageAt: NOW, stopped: false, unaccompanied: true, automationPaused: false, preview: 'Saya mau tanya soal paket waralaba', ...over,
});
const listing = (rows = [row()]) => ({ rows, next: null, waiting: rows.length, oldest: 45 });
const thread = (over = {}) => ({
  id: CHAT, state: 'WITH_CS', phone: PHONE, profileName: 'Budi Santoso', assignedTo: ME, assignedName: 'Ani', handoffAt: NOW, windowUntil: new Date(Date.now() + 4.5 * 3_600_000), closedAt: null, waitMinutes: null,
  messages: [{ id: 'm1', direction: 'IN', sender: 'CUSTOMER', senderAccount: null, kind: 'TEXT', body: 'Halo, saya mau tanya paket', status: 'RECEIVED', errorCode: null, createdAt: NOW }],
  ...over,
});
const facts = (over = {}) => ({ prospectId: PROSPECT, prospectName: 'Budi Santoso', automationPaused: false, stopped: false, marketingOk: true, runs: [], ...over });

beforeEach(() => {
  vi.clearAllMocks();
  for (const [k, v] of Object.entries(READY)) vi.stubEnv(k, v);
  access.mockResolvedValue(full());
  m.listSales.mockResolvedValue(listing());
  m.salesCounts.mockResolvedValue({ waiting: 3, withSales: 2, late: 1 });
  m.openThread.mockResolvedValue(thread());
  m.revealPhone.mockResolvedValue(PHONE);
  m.chatFacts.mockResolvedValue(facts());
  m.approvedTemplates.mockResolvedValue([]);
  m.loadSettings.mockResolvedValue(null);
  m.loadSequenceCaps.mockResolvedValue([]);
  document.documentElement.lang = 'id';
});
afterEach(() => vi.unstubAllEnvs());

describe('/calon-mitra/wa while number 3 is off or not ready', () => {
  it('says it is not open, and reads nothing', async () => {
    vi.stubEnv('WA3_ENABLED', '');
    expect(await show(SalesInboxPage({ searchParams: q() }))).toContain('WhatsApp nomor 3 belum dibuka.');
    expect(await show(SalesThreadPage({ params: Promise.resolve({ id: CHAT }), searchParams: q() }))).toContain('WhatsApp nomor 3 belum dibuka.');
    expect(m.listSales).not.toHaveBeenCalled();
    expect(m.openThread).not.toHaveBeenCalled();
  });
  it('says the key set is incomplete, and why the entity is refused, to someone with settings', async () => {
    access.mockResolvedValue(full({ settings: true }));
    vi.stubEnv('WA2_LEGAL_ENTITY_ID', ENTITY);
    const text = await show(SalesInboxPage({ searchParams: q() }));
    expect(text).toContain('WhatsApp nomor 3 belum siap.');
    expect(text).toContain('sama dengan badan hukum nomor 2');
    expect(m.listSales).not.toHaveBeenCalled();
  });
  it('is closed to a person whose entities do not include number 3\'s', async () => {
    access.mockResolvedValue(full({ legalEntities: [{ id: CS_ENTITY, name: 'PT Operator' }] }));
    expect(await show(SalesInboxPage({ searchParams: q() }))).toContain('tidak terbuka untuk Anda');
    expect(m.listSales).not.toHaveBeenCalled();
  });
});

describe('the gate', () => {
  it('shows no chat to someone without CRM access, or while access cannot be read', async () => {
    access.mockResolvedValue({ kind: 'none', reason: 'no-capability' });
    expect(await show(SalesInboxPage({ searchParams: q() }))).toContain('Anda belum punya akses');
    access.mockResolvedValue({ kind: 'unavailable' });
    expect(await show(SalesInboxPage({ searchParams: q() }))).toContain('tidak bisa dibaca');
    expect(m.listSales).not.toHaveBeenCalled();
    expect(m.salesCounts).not.toHaveBeenCalled();
  });
  it('gives the aggregate level counts only: no name, no number, no text, and no thread', async () => {
    access.mockResolvedValue({ kind: 'aggregate', legalEntities: [{ id: ENTITY, name: 'PT Hydromart Kelola Profesional' }] });
    const text = await show(SalesInboxPage({ searchParams: q() }));
    expect(text).toContain('Menunggu Sales 3');
    expect(text).not.toContain('Budi');
    expect(m.listSales).not.toHaveBeenCalled();
    expect(await show(SalesThreadPage({ params: Promise.resolve({ id: CHAT }), searchParams: q() }))).not.toContain('Halo, saya mau tanya paket');
    expect(m.openThread).not.toHaveBeenCalled();
  });
});

describe('the list', () => {
  it('masks the number and shows the SLA, STOP, unaccompanied and window chips', async () => {
    m.listSales.mockResolvedValue(listing([row({ stopped: true })]));
    const text = await show(SalesInboxPage({ searchParams: q() }));
    expect(text).toContain('+62 8xx-xxxx-7890');
    expect(text).not.toContain(PHONE);
    expect(text).toContain('Budi');
    expect(text).not.toContain('Santoso');
    expect(text).toContain('Kuning: lewat 30 mnt kerja');
    expect(text).toContain('STOP');
    expect(text).toContain('Belum didampingi');
    expect(text).toContain('sisa 2 j');
    expect(text).not.toContain('Saya mau tanya');
  });
  it('shows the preview only on Saya, and falls back to Antrean for an unknown tab', async () => {
    expect(await show(SalesInboxPage({ searchParams: q({ tab: 'saya' }) }))).toContain('Saya mau tanya soal paket');
    await show(SalesInboxPage({ searchParams: q({ tab: 'rahasia' }) }));
    expect(m.listSales).toHaveBeenLastCalledWith(expect.anything(), { id: ME }, 'antrean', null);
  });
  it('says so when the tab is empty', async () => {
    m.listSales.mockResolvedValue(listing([]));
    expect(await show(SalesInboxPage({ searchParams: q() }))).toContain('Tidak ada percakapan di tab ini');
  });
});

describe('the thread', () => {
  it('shows the text, the masked number, and Lihat nomor; the full number only after the audited reveal', async () => {
    const text = await show(SalesThreadPage({ params: Promise.resolve({ id: CHAT }), searchParams: q() }));
    expect(text).toContain('Halo, saya mau tanya paket');
    expect(text).toContain('+62 8xx-xxxx-7890');
    expect(text).toContain('Lihat nomor');
    expect(m.revealPhone).not.toHaveBeenCalled();
    const revealed = await show(SalesThreadPage({ params: Promise.resolve({ id: CHAT }), searchParams: q({ nomor: '1' }) }));
    expect(m.revealPhone).toHaveBeenCalledTimes(1);
    expect(revealed).toContain('+62 812-3456-7890');
  });
  it('offers the reply box while the window is open, and the approved templates once it is closed', async () => {
    expect(await show(SalesThreadPage({ params: Promise.resolve({ id: CHAT }), searchParams: q() }))).toContain('Balasan');
    m.openThread.mockResolvedValue(thread({ windowUntil: new Date(Date.now() - 1000) }));
    m.approvedTemplates.mockResolvedValue([{ name: 'sales_ringan', category: 'MARKETING', text: 'Halo, ini Hydromart. Kamu sempat bertanya soal kemitraan waralaba.' }]);
    const text = await show(SalesThreadPage({ params: Promise.resolve({ id: CHAT }), searchParams: q() }));
    expect(text).toContain('Jendela 24 jam tutup: kirim template');
    expect(text).toContain('Kirim sales_ringan');
    expect(text).not.toContain('Balasan');
  });
  it('hides a marketing template from a person who did not say Boleh', async () => {
    m.openThread.mockResolvedValue(thread({ windowUntil: new Date(Date.now() - 1000) }));
    m.chatFacts.mockResolvedValue(facts({ marketingOk: false }));
    m.approvedTemplates.mockResolvedValue([{ name: 'sales_ringan', category: 'MARKETING', text: 'Halo, ini Hydromart.' }]);
    const text = await show(SalesThreadPage({ params: Promise.resolve({ id: CHAT }), searchParams: q() }));
    expect(text).not.toContain('Kirim sales_ringan');
    expect(text).toContain('belum setuju');
  });
  it('shows the live automatic run and the Hentikan button only while one runs', async () => {
    m.chatFacts.mockResolvedValue(facts({ runs: [{ id: 'r1', label: 'Follow-up 2 dari 3, berikutnya Rabu 08.10 WIB' }] }));
    const text = await show(SalesThreadPage({ params: Promise.resolve({ id: CHAT }), searchParams: q() }));
    expect(text).toContain('Follow-up 2 dari 3, berikutnya Rabu 08.10 WIB');
    expect(text).toContain('Hentikan otomatisasi');
    m.chatFacts.mockResolvedValue(facts());
    expect(await show(SalesThreadPage({ params: Promise.resolve({ id: CHAT }), searchParams: q() }))).not.toContain('Hentikan otomatisasi');
  });
  it('is a 404 for a chat the entity does not hold (RLS answers null)', async () => {
    m.openThread.mockResolvedValue(null);
    await expect(SalesThreadPage({ params: Promise.resolve({ id: CHAT }), searchParams: q() })).rejects.toThrow('NOT_FOUND');
    await expect(SalesThreadPage({ params: Promise.resolve({ id: 'x' }), searchParams: q() })).rejects.toThrow('NOT_FOUND');
  });
  it('offers Ambil on an unassigned chat and Alihkan only with a calon mitra behind it', async () => {
    m.openThread.mockResolvedValue(thread({ state: 'WAITING_CS', assignedTo: null, assignedName: null }));
    const text = await show(SalesThreadPage({ params: Promise.resolve({ id: CHAT }), searchParams: q() }));
    expect(text).toContain('Ambil');
    expect(text).toContain('Alihkan');
    m.chatFacts.mockResolvedValue(facts({ prospectId: null }));
    expect(await show(SalesThreadPage({ params: Promise.resolve({ id: CHAT }), searchParams: q() }))).not.toContain('Alihkan');
  });
});

describe('the caps card on the settings page', () => {
  const caps = (over = {}) => ({ caps: [{ category: 'MARKETING', monthlyMessages: 0, rateIdr: null, monthlyCostIdr: null, paused: false, used: 0, costIdr: 0, ...over }], templates: [], problems: [], history: [] });
  const card = (a = full({ settings: true })) => show(Promise.resolve(waCapsCard({ access: a as never, q: {} })));
  it('says "belum dibuka" while number 3 is off, and offers no form', async () => {
    vi.stubEnv('WA3_ENABLED', '');
    const text = await card();
    expect(text).toContain('Belum dibuka');
    expect(text).not.toContain('Simpan');
  });
  it('names the refusal reason when the entity equals number 2\'s', async () => {
    vi.stubEnv('WA2_LEGAL_ENTITY_ID', ENTITY);
    const text = await card();
    expect(text).toContain('Konfigurasi belum lengkap');
    expect(text).toContain('WA3_LEGAL_ENTITY_ID');
    expect(text).toContain('sama dengan badan hukum nomor 2');
  });
  it('shows the three categories with the rate "belum diisi" until it is typed, and the five templates', async () => {
    m.loadSettings.mockResolvedValue(caps());
    m.loadSequenceCaps.mockResolvedValue([
      { sequence: 'FOLLOWUP', label: 'Follow-up', monthlyMessages: 0, paused: false, used: 0 },
      { sequence: 'REENGAGE', label: 'Hubungi kembali', monthlyMessages: 30, paused: true, used: 4 },
    ]);
    const text = await card();
    expect(text).toContain('Urutan otomatis belum dibuka');
    expect(text).toContain('Hubungi kembali (dijeda)');
    expect(text).toContain('Pemasaran');
    expect(text).toContain('belum diisi');
    expect(text).toContain('Tarif belum diisi');
    for (const name of ['sales_ringan', 'sales_proposal', 'sales_reengage', 'sales_jadwal_konfirmasi', 'sales_jadwal_pengingat']) expect(text).toContain(name);
    expect(m.loadSettings).toHaveBeenCalledWith(expect.objectContaining({ cfg: expect.objectContaining({ line: 'SALES' }) }), expect.anything());
  });
});
