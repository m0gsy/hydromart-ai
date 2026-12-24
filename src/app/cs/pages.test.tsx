// @vitest-environment jsdom
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const ME = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const CHAT = '5a5a5a5a-5a5a-4a5a-8a5a-5a5a5a5a5a5a';
const ENTITY = '3f1e2d4c-8b7a-4f60-9e21-5c4b3a291807';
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
vi.mock('@/lib/auth/session', () => ({ requireSession: vi.fn(async () => ({ sub: ME, role: 'HEAD_OFFICE', depotId: null, exp: 0, token: 'jwt' })) }));
vi.mock('@/lib/db', () => ({ prisma: {} }));
const access = vi.hoisted(() => vi.fn());
vi.mock('@/lib/wa/access', async (orig) => ({ ...(await orig<typeof import('@/lib/wa/access')>()), csAccess: (...a: unknown[]) => access(...a) }));
const { listConversations, openThread, revealPhone, loadSettings } = vi.hoisted(() => ({ listConversations: vi.fn(), openThread: vi.fn(), revealPhone: vi.fn(), loadSettings: vi.fn() }));
vi.mock('@/lib/wa/cs', async (orig) => ({ ...(await orig<typeof import('@/lib/wa/cs')>()), listConversations, openThread, revealPhone, loadSettings }));

import CsPage from './page';
import CsThreadPage from './[id]/page';
import CsSettingsPage from './setelan/page';

const READY = {
  WA2_ENABLED: 'true',
  WA2_ACCESS_TOKEN: 'A'.repeat(40),
  WA2_APP_SECRET: 's'.repeat(40),
  WA2_VERIFY_TOKEN: 'v'.repeat(40),
  WA2_PHONE_NUMBER_ID: '555666777',
  WA2_WABA_ID: '100200300',
  WA2_GRAPH_VERSION: 'v21.0',
  WA2_LEGAL_ENTITY_ID: ENTITY,
};
const okAccess = (over = {}) => ({ kind: 'ok', read: true, reply: true, manage: false, accountId: ME, role: 'HEAD_OFFICE', name: 'Ani', ...over });
const q = (query: Record<string, string> = {}) => Promise.resolve(query);

async function show(node: Promise<React.ReactNode>) {
  document.body.innerHTML = renderToStaticMarkup(<>{await node}</>);
  return document.body.textContent ?? '';
}
const row = (over = {}) => ({
  id: CHAT, phone: PHONE, profileName: 'Budi Santoso', state: 'WAITING_CS', handoffAt: NOW, waitMinutes: 20, unread: 2, assignedName: null, assignedTo: null,
  lastMessageAt: NOW, closedAt: null, preview: 'Pesanan saya belum datang sudah tiga hari padahal sudah bayar lunas', ...over,
});
const listing = (rows = [row()]) => ({ rows, next: null, waiting: rows.length, oldest: 20, answeredToday: 3, banner: null });
const thread = (over = {}) => ({
  id: CHAT, state: 'WITH_CS', phone: PHONE, profileName: 'Budi Santoso', assignedTo: ME, assignedName: 'Ani', handoffAt: NOW, windowUntil: new Date(Date.now() + 4.5 * 3_600_000),
  closedAt: null, waitMinutes: null,
  messages: [{ id: 'm1', direction: 'IN', sender: 'CUSTOMER', senderAccount: null, kind: 'TEXT', body: 'Halo, galon saya belum datang', status: 'RECEIVED', errorCode: null, createdAt: NOW }],
  ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  for (const [k, v] of Object.entries(READY)) vi.stubEnv(k, v);
  access.mockResolvedValue(okAccess());
  listConversations.mockResolvedValue(listing());
  openThread.mockResolvedValue(thread());
  revealPhone.mockResolvedValue(PHONE);
  loadSettings.mockResolvedValue(null);
  document.documentElement.lang = 'id';
});
afterEach(() => vi.unstubAllEnvs());

describe('/cs while number 2 is off', () => {
  it('is a 404 on every screen, before anything is read', async () => {
    vi.stubEnv('WA2_ENABLED', '');
    await expect(CsPage({ searchParams: q() })).rejects.toThrow('NOT_FOUND');
    await expect(CsThreadPage({ params: Promise.resolve({ id: CHAT }), searchParams: q() })).rejects.toThrow('NOT_FOUND');
    await expect(CsSettingsPage({ searchParams: q() })).rejects.toThrow('NOT_FOUND');
    expect(access).not.toHaveBeenCalled();
  });
  it('says the key set is incomplete (enabled, not ready) and reads no chat', async () => {
    vi.stubEnv('WA2_WABA_ID', '');
    expect(await show(CsPage({ searchParams: q() }))).toContain('WhatsApp nomor 2 belum siap.');
    expect(listConversations).not.toHaveBeenCalled();
  });
});

describe('the gate', () => {
  it('shows no queue to someone without read, or while access cannot be read', async () => {
    access.mockResolvedValue({ kind: 'none' });
    expect(await show(CsPage({ searchParams: q() }))).toContain('Anda belum punya akses ke Inbox CS.');
    access.mockResolvedValue({ kind: 'unavailable' });
    expect(await show(CsPage({ searchParams: q() }))).toContain('Akses Inbox CS tidak bisa dibaca sekarang.');
    expect(await show(CsThreadPage({ params: Promise.resolve({ id: CHAT }), searchParams: q() }))).toContain('tidak bisa dibaca');
    expect(listConversations).not.toHaveBeenCalled();
    expect(openThread).not.toHaveBeenCalled();
  });
});

describe('the list', () => {
  it('masks the number, keeps the first word of the name and shows no text on the shared queue', async () => {
    const text = await show(CsPage({ searchParams: q({ tab: 'menunggu' }) }));
    expect(text).toContain('+62 8xx-xxxx-7890');
    expect(text).toContain('Budi');
    expect(text).not.toContain(PHONE);
    expect(text).not.toContain('1234567');
    expect(text).not.toContain('Santoso');
    expect(text).not.toContain('Pesanan saya');
    expect(text).toContain('menunggu 20 mnt');
  });
  it('shows a preview only on the Saya tab', async () => {
    expect(await show(CsPage({ searchParams: q({ tab: 'saya' }) }))).toContain('Pesanan saya belum datang');
    expect(await show(CsPage({ searchParams: q({ tab: 'semua' }) }))).not.toContain('Pesanan saya');
  });
  it('says so when nobody waits, and falls back to the Menunggu tab for an unknown tab', async () => {
    listConversations.mockResolvedValue(listing([]));
    expect(await show(CsPage({ searchParams: q({ tab: 'rahasia' }) }))).toContain('Tidak ada percakapan yang menunggu');
    expect(listConversations).toHaveBeenCalledWith(expect.anything(), { id: ME }, 'menunggu', null);
  });
});

describe('the thread', () => {
  const open = (query: Record<string, string> = {}) => show(CsThreadPage({ params: Promise.resolve({ id: CHAT }), searchParams: q(query) }));

  it('is a 404 for an id that is not a UUID or a chat that does not exist', async () => {
    await expect(CsThreadPage({ params: Promise.resolve({ id: 'nope' }), searchParams: q() })).rejects.toThrow('NOT_FOUND');
    openThread.mockResolvedValue(null);
    await expect(open()).rejects.toThrow('NOT_FOUND');
  });
  it('shows the masked number, the open window and the reply box to the person who holds the chat', async () => {
    const text = await open();
    expect(text).toContain('+62 8xx-xxxx-7890');
    expect(text).not.toContain(PHONE);
    expect(text).toMatch(/Jendela terbuka, sisa 4 j/);
    expect(text).toContain('Halo, galon saya belum datang');
    expect(document.querySelector('textarea[name="teks"]')).not.toBeNull();
    expect(revealPhone).not.toHaveBeenCalled();
  });
  it('hides the reply box from someone who does not hold the chat or may not reply', async () => {
    openThread.mockResolvedValue(thread({ assignedTo: OTHER, assignedName: 'Rina' }));
    await open();
    expect(document.querySelector('textarea[name="teks"]')).toBeNull();
    openThread.mockResolvedValue(thread());
    access.mockResolvedValue(okAccess({ reply: false, manage: true }));
    const text = await open();
    expect(document.querySelector('textarea[name="teks"]')).toBeNull();
    expect(text).not.toContain('Tampilkan nomor');
  });
  it('offers the template, with its exact text, once the window has closed', async () => {
    openThread.mockResolvedValue(thread({ windowUntil: new Date(Date.now() - 1000) }));
    const text = await open();
    expect(text).toContain('Jendela tertutup: hanya template');
    expect(text).toContain('Halo, tim CS Hydromart ingin melanjutkan percakapan sebelumnya.');
    expect(text).toContain('Kirim template lanjutan');
    expect(document.querySelector('textarea[name="teks"]')).toBeNull();
  });
  it('reveals the full number only on request and only to a replier (the reveal itself is audited in cs.ts)', async () => {
    expect(await open({ nomor: '1' })).toContain('+62 812-3456-7890');
    expect(revealPhone).toHaveBeenCalledOnce();
    revealPhone.mockClear();
    access.mockResolvedValue(okAccess({ reply: false }));
    expect(await open({ nomor: '1' })).not.toContain('812-3456-7890');
    expect(revealPhone).not.toHaveBeenCalled();
  });
  it('does not offer Ambil alih to a manager who may not reply', async () => {
    openThread.mockResolvedValue(thread({ assignedTo: OTHER, assignedName: 'Rina' }));
    access.mockResolvedValue(okAccess({ reply: false, manage: true }));
    expect(await open()).not.toContain('Ambil alih');
    access.mockResolvedValue(okAccess({ reply: true, manage: true }));
    expect(await open()).toContain('Ambil alih');
  });
  it('says who took the chat when a claim lost the race', async () => {
    openThread.mockResolvedValue(thread({ assignedTo: OTHER, assignedName: 'Rina' }));
    expect(await open({ e: 'TAKEN' })).toContain('Sudah diambil Rina');
  });
});

describe('the settings', () => {
  const open = (query: Record<string, string> = {}) => show(CsSettingsPage({ searchParams: q(query) }));
  it('lists the missing key NAMES to a manager while the set is incomplete, never a value', async () => {
    vi.stubEnv('WA2_WABA_ID', '');
    vi.stubEnv('WA2_VERIFY_TOKEN', 'short');
    access.mockResolvedValue(okAccess({ manage: true }));
    const text = await open();
    expect(text).toContain('Konfigurasi belum lengkap');
    expect(text).toContain('WA2_WABA_ID');
    expect(text).toContain('WA2_VERIFY_TOKEN');
    expect(text).not.toContain('short');
    expect(loadSettings).not.toHaveBeenCalled();
  });
  it('gives a reader only the pause button, with the confirmation the owner asked for', async () => {
    const text = await open({ jeda: '1' });
    expect(text).toContain('Jeda semua pengiriman WhatsApp CS? Pesan masuk tetap tersimpan.');
    expect(text).not.toContain('Terkirim bulan ini, batas dan biaya');
    expect(document.querySelector('input[name="yakin"][required]')).not.toBeNull();
    expect(text).not.toContain('Hapus data satu nomor');
  });
  it('shows a manager the caps, the template and the history, and no message text', async () => {
    access.mockResolvedValue(okAccess({ manage: true }));
    loadSettings.mockResolvedValue({
      caps: [
        { category: 'SERVICE', monthlyMessages: 1000, rateIdr: null, monthlyCostIdr: null, paused: false, used: 850, costIdr: 0 },
        { category: 'UTILITY', monthlyMessages: 100, rateIdr: 400, monthlyCostIdr: null, paused: false, used: 10, costIdr: 4000 },
      ],
      templates: [{ name: 'cs_lanjutan', status: 'APPROVED', category: 'UTILITY' }],
      problems: [{ id: 'p1', category: 'UTILITY', errorCode: 'CAP', status: 'CANCELLED', at: NOW }],
      history: [{ id: 'h1', at: NOW, actor: ME, action: 'CAP_EDIT', conversationId: null }],
    });
    const text = await open();
    expect(text).toContain('Tarif belum diisi');
    expect(text).toContain('APPROVED');
    expect(text).toContain('Pemakaian pesan bulan ini sudah 80% dari batas.');
    expect(text).toContain('CAP_EDIT');
    expect(text).toContain('Hapus data satu nomor');
    expect(document.querySelector('input[name="nomor"][required]')).not.toBeNull();
    expect(document.querySelectorAll('input[name="yakin"][required]')).toHaveLength(1);
  });
  it('says what an erasure did, and why one was refused', async () => {
    access.mockResolvedValue(okAccess({ manage: true }));
    expect(await open({ ok: 'ERASED' })).toContain('Catatan STOP dan bukti izin tetap disimpan.');
    expect(await open({ e: 'NO_NUMBER' })).toContain('Nomor ini tidak punya data di WhatsApp nomor 2.');
  });
});
