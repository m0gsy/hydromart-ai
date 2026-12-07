// @vitest-environment jsdom
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT ${to}`);
  },
  notFound: () => {
    throw new Error('NOT_FOUND');
  },
}));
vi.mock('@/lib/auth/session', () => ({ requireSession: vi.fn(async () => ({ sub: '11111111-1111-4111-8111-111111111111', role: 'MARKETING', depotId: null, exp: 0, token: 'jwt' })) }));
const access = vi.hoisted(() => vi.fn());
vi.mock('@/lib/agents/access', () => ({ teamAccess: (...a: unknown[]) => access(...a) }));
const db = vi.hoisted(() => ({ contentItem: { findMany: vi.fn() }, killSwitch: { findMany: vi.fn(async (): Promise<{ scope: string }[]> => []) } }));
vi.mock('@/lib/db', () => ({ prisma: db }));
const tts = vi.hoisted(() => ({ ttsMonth: vi.fn(), setTtsCap: vi.fn() }));
vi.mock('@/lib/video/tts-cap', () => tts);

import VideoPage from './page';

const MARKETING = { kind: 'ok', read: true, manage: false, stop: false, role: 'MARKETING' };
const q = (query: Record<string, string> = {}) => Promise.resolve(query);
const row = (over: Record<string, unknown> = {}) => ({
  id: '33333333-3333-4333-8333-333333333333',
  title: 'Video depot',
  channel: 'TIKTOK',
  status: 'APPROVED',
  scheduledOn: '2020-01-01',
  tayangOn: null,
  tayangUrl: null,
  videoAsset: { durationSec: 30, aspect: 'VERTICAL', trackingCode: 'v-abc123' },
  ...over,
});
async function show(node: Promise<React.ReactNode>) {
  document.body.innerHTML = renderToStaticMarkup(<>{await node}</>);
  return document.body.textContent ?? '';
}

describe('/video', () => {
  beforeEach(() => {
    access.mockResolvedValue(MARKETING);
    db.contentItem.findMany.mockResolvedValue([row()]);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.clearAllMocks();
  });

  it('is 404 and reads nothing while VIDEO_ENABLED is blank', async () => {
    await expect(VideoPage({ searchParams: q() })).rejects.toThrow('NOT_FOUND');
    expect(db.contentItem.findMany).not.toHaveBeenCalled();
  });

  it('lists the library with the code, and flags an approved video whose day has passed as not uploaded', async () => {
    vi.stubEnv('VIDEO_ENABLED', 'true');
    const text = await show(VideoPage({ searchParams: q() }));
    expect(text).toContain('Pustaka video');
    expect(text).toContain('Video depot');
    expect(text).toContain('v-abc123');
    expect(text).toContain('Belum diunggah');
  });

  it('shows the upload schedule grouped by channel, with the overdue video first', async () => {
    vi.stubEnv('VIDEO_ENABLED', 'true');
    db.contentItem.findMany.mockResolvedValueOnce([row({ id: 'a', scheduledOn: '2999-01-01', status: 'PENDING' })]).mockResolvedValueOnce([row()]);
    const text = await show(VideoPage({ searchParams: q({ tab: 'jadwal' }) }));
    expect(text).toContain('TikTok');
    expect(text).toContain('Belum diunggah');
  });

  it('says where the clips go while VIDEO_RENDER_ENABLED is on, and that no video file is here while it is off', async () => {
    vi.stubEnv('VIDEO_ENABLED', 'true');
    let text = await show(VideoPage({ searchParams: q() }));
    expect(text).toContain('Tidak ada berkas video di sini');
    expect(text).not.toContain('Klip depot dipasang per frame');
    vi.stubEnv('VIDEO_RENDER_ENABLED', 'true');
    text = await show(VideoPage({ searchParams: q() }));
    expect(text).toContain('Naskah, jadwal, klip, dan alamat publik tiap video. Klip depot dipasang per frame di halaman storyboard');
    expect(text).not.toContain('Tidak ada berkas video di sini');
  });

  describe('AI-18c: the narration cap', () => {
    const MANAGE = { kind: 'ok', read: true, manage: true, stop: true, role: 'DIREKTUR' };
    beforeEach(() => {
      vi.stubEnv('VIDEO_ENABLED', 'true');
      vi.stubEnv('VIDEO_RENDER_ENABLED', 'true');
      access.mockResolvedValue(MANAGE);
      tts.ttsMonth.mockResolvedValue({ used: 1234, cap: 30_000 });
    });
    const form = () => document.querySelector('section[aria-labelledby="narasi-bulan-ini"] form');

    it("shows a manage user this month's narration use and the cap editor, the cap filled in", async () => {
      const text = await show(VideoPage({ searchParams: q() }));
      expect(text).toContain('Narasi suara');
      expect(text).toContain('1.234 dari 30.000 karakter bulan ini');
      const input = form()!.querySelector('input[name="plafon"]')!;
      expect(input.getAttribute('value')).toBe('30000');
      expect(input.getAttribute('inputmode')).toBe('numeric');
      expect(form()!.textContent).toContain('Contoh: 30000 atau 30.000');
      expect(form()!.textContent).toContain('Simpan');
    });

    it('says that nothing is spoken while there is no cap', async () => {
      tts.ttsMonth.mockResolvedValue({ used: 0, cap: null });
      const text = await show(VideoPage({ searchParams: q() }));
      expect(text).toContain('0 karakter bulan ini. Plafon belum diatur, jadi narasi tidak dibuat.');
      expect(form()!.querySelector('input[name="plafon"]')!.hasAttribute('value')).toBe(false);
    });

    it('is not there for a role that does not manage, nor while VIDEO_RENDER_ENABLED is off', async () => {
      access.mockResolvedValue(MARKETING);
      expect(await show(VideoPage({ searchParams: q() }))).not.toContain('Narasi suara');
      access.mockResolvedValue(MANAGE);
      vi.stubEnv('VIDEO_RENDER_ENABLED', '');
      expect(await show(VideoPage({ searchParams: q() }))).not.toContain('Narasi suara');
      expect(tts.ttsMonth).not.toHaveBeenCalled();
    });

    it('tells what the last save did', async () => {
      expect(await show(VideoPage({ searchParams: q({ ok: 'TTS_CAP_SAVED' }) }))).toContain('Plafon narasi disimpan.');
      expect(await show(VideoPage({ searchParams: q({ e: 'BAD_CAP' }) }))).toContain('Plafon harus angka 0 sampai 1.000.000 karakter.');
      expect(await show(VideoPage({ searchParams: q({ e: 'NOT_ALLOWED' }) }))).toContain('Peran Anda tidak boleh melakukan ini.');
    });

    it('tells what went wrong when a storyboard form with a bad post id lands here', async () => {
      expect(await show(VideoPage({ searchParams: q({ e: 'NO_ITEM' }) }))).toContain('Naskah video tidak ditemukan.');
      expect(await show(VideoPage({ searchParams: q({ e: 'NO_FRAME' }) }))).toContain('Frame itu tidak ada lagi. Muat ulang halaman.');
      // AI-18d: "Buat video" with a bad post id, from a role that may not make videos.
      expect(await show(VideoPage({ searchParams: q({ e: 'NOT_RENDERER' }) }))).toContain('Peran Anda tidak boleh membuat video.');
    });
  });

  describe('AI-18d: the switch "Hentikan pembuatan video"', () => {
    const MANAGE = { kind: 'ok', read: true, manage: true, stop: true, role: 'DIREKTUR' };
    beforeEach(() => {
      vi.stubEnv('VIDEO_ENABLED', 'true');
      vi.stubEnv('VIDEO_RENDER_ENABLED', 'true');
      access.mockResolvedValue(MANAGE);
      tts.ttsMonth.mockResolvedValue({ used: 0, cap: 30_000 });
    });
    const form = () => document.querySelector('section[aria-labelledby="pembuatan-video"] form');

    it('shows a manage user the switch with a required reason, under the narration cap', async () => {
      const text = await show(VideoPage({ searchParams: q() }));
      expect(text).toContain('Pembuatan video');
      expect(form()!.querySelector('input[name="aksi"]')!.getAttribute('value')).toBe('stop');
      expect(form()!.querySelector('input[name="alasan"]')!.hasAttribute('required')).toBe(true);
      expect(text.indexOf('Narasi suara')).toBeLessThan(text.indexOf('Pembuatan video'));
    });

    it('is not there for a role that does not manage, nor while VIDEO_RENDER_ENABLED is off', async () => {
      access.mockResolvedValue(MARKETING);
      await show(VideoPage({ searchParams: q() }));
      expect(form()).toBeNull();
      access.mockResolvedValue(MANAGE);
      vi.stubEnv('VIDEO_RENDER_ENABLED', '');
      await show(VideoPage({ searchParams: q() }));
      expect(form()).toBeNull();
      expect(db.killSwitch.findMany).not.toHaveBeenCalled();
    });

    it('tells what the last flip did, and a reason left out', async () => {
      expect(await show(VideoPage({ searchParams: q({ ok: 'RENDER_STOPPED' }) }))).toContain('Pembuatan video dihentikan. Video yang antre dibatalkan.');
      expect(await show(VideoPage({ searchParams: q({ ok: 'RENDER_STARTED' }) }))).toContain('Pembuatan video dinyalakan lagi.');
      expect(await show(VideoPage({ searchParams: q({ e: 'REASON_REQUIRED' }) }))).toContain('Tulis alasan (1 sampai 500 karakter).');
    });
  });

  it('shows the gate to a role that may not read', async () => {
    vi.stubEnv('VIDEO_ENABLED', 'true');
    access.mockResolvedValue({ kind: 'none' });
    const text = await show(VideoPage({ searchParams: q() }));
    expect(text).not.toContain('v-abc123');
  });
});
