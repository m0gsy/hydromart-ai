// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT ${to}`);
  },
  notFound: () => {
    throw new Error('NOT_FOUND');
  },
  unstable_rethrow: vi.fn(),
}));
vi.mock('@/lib/auth/session', () => ({ requireSession: vi.fn(async () => ({ sub: '11111111-1111-4111-8111-111111111111', role: 'MARKETING', depotId: null, exp: 0, token: 'jwt' })) }));
const access = vi.hoisted(() => vi.fn());
vi.mock('@/lib/agents/access', () => ({ teamAccess: (...a: unknown[]) => access(...a) }));
const db = vi.hoisted(() => ({ contentItem: { findUnique: vi.fn() }, claim: { findFirst: vi.fn(async () => null) }, videoClip: { findMany: vi.fn() } }));
vi.mock('@/lib/db', () => ({ prisma: db }));
const narration = vi.hoisted(() => ({ keptNarration: vi.fn(), listen: vi.fn() }));
vi.mock('@/lib/video/narration', () => narration);
// AI-18d: the made videos and the switch, read only with VIDEO_RENDER_ENABLED.
const rendersOf = vi.hoisted(() => vi.fn(async (): Promise<unknown[]> => []));
vi.mock('@/lib/video/render', async (orig) => ({ ...(await orig<typeof import('@/lib/video/render')>()), rendersOf }));
const isSwitchedOff = vi.hoisted(() => vi.fn(async () => false));
vi.mock('@/lib/llm-guard', async (orig) => ({ ...(await orig<typeof import('@/lib/llm-guard')>()), isSwitchedOff }));
// The page's own refresh while a video is made, as a mark in the markup.
vi.mock('../auto-refresh', () => ({ AutoRefresh: ({ seconds }: { seconds: number }) => <i data-refresh={seconds} /> }));
// The uploader renders as it is; its props are kept to read what the page hands it.
const uploads = vi.hoisted(() => [] as { n: number; unfinished: unknown[] }[]);
vi.mock('./clip-client', async (orig) => {
  const real = await orig<typeof import('./clip-client')>();
  return {
    ...real,
    ClipUploader: (p: Parameters<typeof real.ClipUploader>[0]) => {
      uploads.push(p);
      return real.ClipUploader(p);
    },
  };
});

import { requireSession } from '@/lib/auth/session';
import { firstTimeline, narrationText } from '@/lib/video/timeline';

import { SAMPLE_FRAMES } from '../../kit/storyboard-sample';
import { FrameClip, type PostClip } from './clips';
import StoryboardPage from './page';

const ID = '33333333-3333-4333-8333-333333333333';
const params = (id = ID) => Promise.resolve({ id });
const row = (over: Record<string, unknown> = {}) => ({
  id: ID,
  title: 'Video franchise 15 detik',
  channel: 'TIKTOK',
  format: 'VIDEO',
  status: 'PENDING',
  version: 2,
  author: 'AGENT_TEMPLATE',
  createdBy: null,
  body: 'Ingin punya depot air minum isi ulang di lingkungan Anda? Lima tahap.',
  videoAsset: { durationSec: 20, aspect: 'VERTICAL', shotList: 'Adegan 1: pembuka', onScreenText: 'Hydromart', frames: SAMPLE_FRAMES },
  ...over,
});
async function show(node: Promise<React.ReactNode>) {
  document.body.innerHTML = renderToStaticMarkup(<>{await node}</>);
  return document.body.textContent ?? '';
}

describe('/video/[id]', () => {
  beforeEach(() => {
    vi.stubEnv('VIDEO_ENABLED', 'true');
    access.mockResolvedValue({ kind: 'ok', read: true, manage: false, stop: false, role: 'MARKETING' });
    db.contentItem.findUnique.mockResolvedValue(row());
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.clearAllMocks();
  });

  it('is 404 while video is off, for an unknown id, a post that is not a video, and a video without details', async () => {
    vi.stubEnv('VIDEO_ENABLED', '');
    await expect(StoryboardPage({ params: params() })).rejects.toThrow('NOT_FOUND');
    vi.stubEnv('VIDEO_ENABLED', 'true');
    await expect(StoryboardPage({ params: params('x') })).rejects.toThrow('NOT_FOUND');
    db.contentItem.findUnique.mockResolvedValue(row({ format: 'POSTINGAN' }));
    await expect(StoryboardPage({ params: params() })).rejects.toThrow('NOT_FOUND');
    db.contentItem.findUnique.mockResolvedValue(row({ videoAsset: null }));
    await expect(StoryboardPage({ params: params() })).rejects.toThrow('NOT_FOUND');
  });

  it('draws the frames in 9:16 and 16:9 with the timing, the motion notes, who made it and the links', async () => {
    const text = await show(StoryboardPage({ params: params() }));
    for (const t of ['Storyboard Video franchise 15 detik', 'Dibuat agen Konten (templat)', 'Frame 9:16', 'Frame 16:9', 'Frame 2 · Cara kerja waralaba', '4,0 s.d. 11,0 detik', '20 detik, satu adegan', 'angka 14 naik dari 0', 'Aturan yang dipakai video ini', 'Frame 9:16 untuk Reels dan TikTok', 'Frame 16:9 untuk YouTube', 'Depot air minum isi ulang, dekat rumah Anda', 'Biaya paket: [ANGKA PROSPEKTUS]', '[NOMOR STPW BELUM DIISI]', 'Tidak ada berkas video']) expect(text).toContain(t);
    expect(document.querySelectorAll('[role="img"]')).toHaveLength(4);
    const hrefs = [...document.querySelectorAll('a')].map((a) => a.getAttribute('href'));
    expect(hrefs).toContain(`/inbox?tampil=semua&item=CONTENT%3A${ID}`);
    expect(hrefs).toContain(`/konten/${ID}`);
  });

  it('names the model and the person as the maker', async () => {
    db.contentItem.findUnique.mockResolvedValue(row({ author: 'AGENT_LLM' }));
    expect(await show(StoryboardPage({ params: params() }))).toContain('Dibuat agen Konten (model AI)');
    db.contentItem.findUnique.mockResolvedValue(row({ author: 'PERSON', createdBy: '11111111-1111-4111-8111-111111111111' }));
    expect(await show(StoryboardPage({ params: params() }))).toContain('Dibuat oleh Anda');
  });

  it('falls back to the script text for a video made before frames', async () => {
    db.contentItem.findUnique.mockResolvedValue(row({ videoAsset: { durationSec: 20, aspect: 'VERTICAL', shotList: 'Adegan 1: pembuka', onScreenText: 'Hydromart', frames: null } }));
    const text = await show(StoryboardPage({ params: params() }));
    expect(text).toContain('Video ini dibuat sebelum ada storyboard');
    expect(text).toContain('Adegan 1: pembuka');
    expect(document.querySelectorAll('[role="img"]')).toHaveLength(0);
  });

  it('says so when the words do not fit a storyboard (AI-18b: an edit rebuilds the frames, unless they do not fit)', async () => {
    db.contentItem.findUnique.mockResolvedValue(row({ body: 'Ya. '.repeat(61).trim(), videoAsset: { durationSec: 20, aspect: 'VERTICAL', shotList: 'Adegan 1: pembuka', onScreenText: '', frames: null } }));
    const text = await show(StoryboardPage({ params: params() }));
    expect(text).toContain('Frame tidak bisa disusun: naskah terlalu panjang untuk durasinya.');
    expect(text).not.toContain('sebelum ada storyboard');
  });

  it('shows no clip row and reads no clip while VIDEO_RENDER_ENABLED is off', async () => {
    db.contentItem.findUnique.mockResolvedValue(row({ status: 'DRAFT' }));
    const text = await show(StoryboardPage({ params: params() }));
    expect(text).not.toContain('desain kit mengisi frame');
    expect(text).not.toContain('Pasang klip');
    expect(db.videoClip.findMany).not.toHaveBeenCalled();
    expect(text).toContain('Gambar depot dan orang hanya rekaman asli dari depot: tanpa wajah pelanggan, staf yang tampil sudah setuju');
  });

  describe('AI-18b: clips on frames, with VIDEO_RENDER_ENABLED', () => {
    const CLIP = '44444444-4444-4444-8444-444444444444';
    const HALF = '55555555-5555-4555-8555-555555555555';
    const ME = '11111111-1111-4111-8111-111111111111';
    const OTHER = '66666666-6666-4666-8666-666666666666';
    const half = (attestedBy: string, sourceModifiedMs: bigint | null) => ({ id: HALF, originalName: 'separuh.mov', status: 'UPLOADING', bytes: 1024n, declaredBytes: 9000n, attestedBy, sourceModifiedMs });
    const withClip = (clipId: string) => ({ durationSec: 20, aspect: 'VERTICAL', shotList: 'Adegan 1: pembuka', onScreenText: 'Hydromart', frames: SAMPLE_FRAMES.map((f) => (f.n === 1 ? { ...f, clipId } : f)) });
    beforeEach(() => {
      vi.stubEnv('VIDEO_RENDER_ENABLED', 'true');
      db.contentItem.findUnique.mockResolvedValue(row({ status: 'DRAFT', videoAsset: withClip(CLIP) }));
      uploads.length = 0;
      db.videoClip.findMany.mockResolvedValue([
        { id: CLIP, originalName: 'depot pagi.mp4', status: 'READY', bytes: 5n * 1024n * 1024n, declaredBytes: 5n * 1024n * 1024n, attestedBy: OTHER, sourceModifiedMs: null },
        half(ME, 1_733_500_000_000n),
      ]);
    });

    it('lets a writer of a draft choose among the finished clips of this post, and shows the clip on its frame', async () => {
      const text = await show(StoryboardPage({ params: params() }));
      expect(db.videoClip.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { contentId: ID, purgedAt: null }, select: expect.objectContaining({ attestedBy: true, sourceModifiedMs: true }) }));
      const players = [...document.querySelectorAll('video')].map((v) => v.getAttribute('src'));
      expect(players).toEqual([`/api/video/${ID}/clips/${CLIP}`]);
      expect(text).toContain('depot pagi.mp4');
      expect(text.match(/Ganti klip/g)).toHaveLength(1);
      expect(text.match(/Pasang klip/g)).toHaveLength(3);
      expect(text.match(/Tanpa klip: desain kit mengisi frame\./g)).toHaveLength(3);
      // Only READY clips can be chosen; the unfinished one is offered to the uploader to resume.
      const options = [...document.querySelectorAll('select[name="klip"]')][0]!.querySelectorAll('option');
      expect([...options].map((o) => o.textContent)).toEqual(['Tanpa klip (desain kit)', 'depot pagi.mp4 (5,0 MB)']);
      expect(text).not.toContain('separuh.mov (0,0 MB)');
      expect(text).toContain('Klip ini direkam di depot Hydromart, tanpa wajah pelanggan');
    });

    // The uploader's redirect lands on this same page, so React keeps the select it has: "Simpan pilihan" would send its old
    // "Tanpa klip" and take the new clip off again.
    it('moves the choice to a clip that was just put on the frame, and back when it is taken off', async () => {
      vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
      const clip: PostClip = { id: CLIP, name: 'depot pagi.mp4', status: 'READY', bytes: 1024, declared: 1024, mine: true, modified: null };
      const box = document.createElement('div');
      const root = createRoot(box);
      const choice = async (clipId?: string) => {
        await act(async () => root.render(<FrameClip contentId={ID} frame={{ ...SAMPLE_FRAMES[0]!, clipId }} clips={[clip]} editable />));
        return box.querySelector<HTMLSelectElement>('select[name="klip"]')!.value;
      };
      expect(await choice()).toBe('');
      expect(await choice(CLIP)).toBe(CLIP);
      expect(await choice()).toBe('');
      await act(async () => root.unmount());
      vi.unstubAllGlobals();
    });

    it('offers to resume only an unfinished upload the person started, with the file time it began with', async () => {
      let text = await show(StoryboardPage({ params: params() }));
      expect(text).toContain('Unggahan yang belum selesai: separuh.mov. Pilih berkas yang sama untuk melanjutkannya.');
      expect(uploads.map((u) => u.n)).toEqual([1, 2, 3, 4]);
      for (const u of uploads) expect(u.unfinished).toEqual([{ id: HALF, name: 'separuh.mov', declared: 9000, modified: 1_733_500_000_000 }]);
      uploads.length = 0;
      db.videoClip.findMany.mockResolvedValue([half(ME, null)]);
      await show(StoryboardPage({ params: params() }));
      expect(uploads[0]!.unfinished).toEqual([{ id: HALF, name: 'separuh.mov', declared: 9000, modified: null }]);
      uploads.length = 0;
      db.videoClip.findMany.mockResolvedValue([half(OTHER, 1_733_500_000_000n)]);
      text = await show(StoryboardPage({ params: params() }));
      expect(text).not.toContain('belum selesai');
      expect(uploads.length).toBeGreaterThan(0);
      for (const u of uploads) expect(u.unfinished).toEqual([]);
    });

    it('shows the clips but no choice on a submitted post, or to a role that may not write', async () => {
      db.contentItem.findUnique.mockResolvedValue(row({ status: 'PENDING', videoAsset: withClip(CLIP) }));
      let text = await show(StoryboardPage({ params: params() }));
      expect(document.querySelectorAll('video')).toHaveLength(1);
      expect(text).not.toContain('Pasang klip');
      expect(text).not.toContain('Ganti klip');
      db.contentItem.findUnique.mockResolvedValue(row({ status: 'DRAFT', videoAsset: withClip(CLIP) }));
      access.mockResolvedValue({ kind: 'ok', read: true, manage: false, stop: false, role: 'FINANCE' });
      text = await show(StoryboardPage({ params: params() }));
      expect(document.querySelectorAll('video')).toHaveLength(1);
      expect(text).not.toContain('Pasang klip');
    });

    it("lists the person's own unfinished uploads with Batalkan, on a draft and on a submitted post, and not to a reader", async () => {
      let text = await show(StoryboardPage({ params: params() }));
      const list = () => [...document.querySelectorAll('section[aria-labelledby="unggahan-belum-selesai"] form')];
      expect(text).toContain('Unggahan Anda yang belum selesai');
      expect(text).toContain('separuh.mov (0,0 dari 0,0 MB terkirim)');
      expect(list()).toHaveLength(1);
      expect(Object.fromEntries([...list()[0]!.querySelectorAll('input[type="hidden"]')].map((i) => [i.getAttribute('name'), i.getAttribute('value')]))).toEqual({ id: ID, klip: HALF });
      expect(list()[0]!.textContent).toBe('Batalkan unggahan separuh.mov');
      db.contentItem.findUnique.mockResolvedValue(row({ status: 'PENDING', videoAsset: withClip(CLIP) }));
      await show(StoryboardPage({ params: params() }));
      expect(list()).toHaveLength(1);
      access.mockResolvedValue({ kind: 'ok', read: true, manage: false, stop: false, role: 'FINANCE' });
      text = await show(StoryboardPage({ params: params() }));
      expect(text).not.toContain('Unggahan Anda yang belum selesai');
      expect(list()).toHaveLength(0);
    });

    it('knows the person whatever the case of the id in their session, and lists nobody else', async () => {
      const HEX = 'abcdef12-1111-4111-8111-111111111111';
      vi.mocked(requireSession).mockResolvedValueOnce({ sub: HEX.toUpperCase(), role: 'MARKETING', depotId: null, exp: 0, token: 'jwt' } as never);
      db.videoClip.findMany.mockResolvedValue([half(HEX, null)]);
      await show(StoryboardPage({ params: params() }));
      expect(uploads[0]!.unfinished).toEqual([{ id: HALF, name: 'separuh.mov', declared: 9000, modified: null }]);
      expect(document.querySelectorAll('section[aria-labelledby="unggahan-belum-selesai"] form')).toHaveLength(1);
      db.videoClip.findMany.mockResolvedValue([half(OTHER, null)]);
      await show(StoryboardPage({ params: params() }));
      expect(document.querySelector('section[aria-labelledby="unggahan-belum-selesai"]')).toBeNull();
    });

    it('says when the clip of a frame is gone (purged, or never finished)', async () => {
      db.contentItem.findUnique.mockResolvedValue(row({ status: 'DRAFT', videoAsset: withClip(HALF) }));
      const text = await show(StoryboardPage({ params: params() }));
      expect(text).toContain('Klip frame ini sudah tidak ada');
      expect(document.querySelectorAll('video')).toHaveLength(0);
    });

    it('tells the person what the last choice did', async () => {
      expect(await show(StoryboardPage({ params: params(), searchParams: Promise.resolve({ ok: 'CLIP_ATTACHED' }) }))).toContain('Klip dipasang di frame.');
      expect(await show(StoryboardPage({ params: params(), searchParams: Promise.resolve({ e: 'CLIP_NOT_READY' }) }))).toContain('Klip itu belum selesai diunggah');
      expect(await show(StoryboardPage({ params: params(), searchParams: Promise.resolve({ ok: 'UPLOAD_CANCELLED' }) }))).toContain('Unggahan dibatalkan.');
      expect(await show(StoryboardPage({ params: params(), searchParams: Promise.resolve({ e: 'NOT_CANCELLABLE' }) }))).toContain('Unggahan itu sudah selesai, sudah dibatalkan, atau bukan milik Anda.');
    });
  });

  describe('AI-18c: the Narasi card, with VIDEO_RENDER_ENABLED', () => {
    const AUD = '77777777-7777-4777-8777-777777777777';
    const FINANCE = { kind: 'ok', read: true, manage: false, stop: false, role: 'FINANCE' };
    beforeEach(() => {
      vi.stubEnv('VIDEO_RENDER_ENABLED', 'true');
      db.contentItem.findUnique.mockResolvedValue(row({ status: 'DRAFT' }));
      db.videoClip.findMany.mockResolvedValue([]);
      narration.keptNarration.mockResolvedValue(null);
    });
    const card = () => [...document.querySelectorAll('section')].find((s) => s.querySelector('h2')?.textContent === 'Narasi');

    it('offers a writer of a draft "Dengar narasi" while the words have no narration yet', async () => {
      await show(StoryboardPage({ params: params() }));
      expect(card()!.textContent).toContain('Belum ada suara untuk naskah ini.');
      const form = card()!.querySelector('form')!;
      expect(form.textContent).toContain('Dengar narasi');
      expect(Object.fromEntries([...form.querySelectorAll('input[type="hidden"]')].map((i) => [i.getAttribute('name'), i.getAttribute('value')]))).toEqual({ id: ID });
      // The words of the first aspect timeline: a 16:9 cut says the same.
      expect(narration.keptNarration).toHaveBeenCalledWith(db, ID, narrationText(firstTimeline(SAMPLE_FRAMES)));
    });

    it('plays the kept narration without the button, and warns when it runs longer than the video allows', async () => {
      narration.keptNarration.mockResolvedValue({ id: AUD, alignment: null, durationMs: 15_000 });
      await show(StoryboardPage({ params: params() }));
      expect(card()!.querySelector('audio')!.getAttribute('src')).toBe(`/api/video/${ID}/audio/${AUD}`);
      expect(card()!.querySelector('form')).toBeNull();
      expect(card()!.textContent).not.toContain('Narasi lebih lama');
      // 30 s of speech for a 20 s video would need a tempo of 1.46.
      narration.keptNarration.mockResolvedValue({ id: AUD, alignment: null, durationMs: 30_000 });
      await show(StoryboardPage({ params: params() }));
      expect(card()!.textContent).toContain('Narasi lebih lama dari durasi video. Pendekkan naskah atau tambah durasi.');
    });

    it('shows a reader, and a writer of a submitted post, the narration but never the button', async () => {
      access.mockResolvedValue(FINANCE);
      narration.keptNarration.mockResolvedValue({ id: AUD, alignment: null, durationMs: 15_000 });
      await show(StoryboardPage({ params: params() }));
      expect(card()!.querySelector('audio')).not.toBeNull();
      narration.keptNarration.mockResolvedValue(null);
      await show(StoryboardPage({ params: params() }));
      expect(card()!.textContent).toContain('Belum ada suara untuk naskah ini.');
      expect(card()!.querySelector('form')).toBeNull();
      access.mockResolvedValue({ kind: 'ok', read: true, manage: false, stop: false, role: 'MARKETING' });
      db.contentItem.findUnique.mockResolvedValue(row({ status: 'PENDING' }));
      await show(StoryboardPage({ params: params() }));
      expect(card()!.querySelector('form')).toBeNull();
    });

    it('is not there while VIDEO_RENDER_ENABLED is off, nor for a post without a storyboard', async () => {
      vi.stubEnv('VIDEO_RENDER_ENABLED', '');
      await show(StoryboardPage({ params: params() }));
      expect(card()).toBeUndefined();
      vi.stubEnv('VIDEO_RENDER_ENABLED', 'true');
      db.contentItem.findUnique.mockResolvedValue(row({ status: 'DRAFT', videoAsset: { durationSec: 20, aspect: 'VERTICAL', shotList: 'Adegan 1: pembuka', onScreenText: '', frames: null } }));
      await show(StoryboardPage({ params: params() }));
      expect(card()).toBeUndefined();
      expect(narration.keptNarration).not.toHaveBeenCalled();
    });

    it('tells what "Dengar narasi" did, beside the words of the clip actions', async () => {
      const said = (query: Record<string, string>) => show(StoryboardPage({ params: params(), searchParams: Promise.resolve(query) }));
      expect(await said({ ok: 'NARRATION_READY' })).toContain('Narasi siap. Putar di bagian Narasi.');
      expect(await said({ e: 'TTS_CAP' })).toContain('Plafon narasi bulan ini habis.');
      expect(await said({ e: 'NOT_WRITER' })).toContain('Peran Anda tidak boleh membuat narasi.');
      expect(await said({ e: 'NOT_DRAFT' })).toContain('Narasi hanya dibuat selama naskah masih draf atau ditolak.');
      // NOT_ALLOWED may come from a clip action, "Dengar narasi" or a lapsed sign-in: words that fit all three.
      expect(await said({ e: 'NOT_ALLOWED' })).toContain('Peran Anda tidak boleh mengubah video ini.');
      expect(await said({ e: 'WRONG_STATE' })).toContain('Klip hanya bisa dipasang selama naskah masih draf atau ditolak.');
    });
  });

  describe('AI-18d: the Video card, with VIDEO_RENDER_ENABLED', () => {
    const R = '88888888-8888-4888-8888-888888888888';
    const FINANCE = { kind: 'ok', read: true, manage: false, stop: false, role: 'FINANCE' };
    const done = (aspect: string, current = true) => ({ id: R, aspect, status: 'DONE', errorCode: null, current });
    beforeEach(() => {
      vi.stubEnv('VIDEO_RENDER_ENABLED', 'true');
      db.contentItem.findUnique.mockResolvedValue(row({ status: 'DRAFT' }));
      db.videoClip.findMany.mockResolvedValue([]);
      narration.keptNarration.mockResolvedValue(null);
      rendersOf.mockResolvedValue([]);
    });
    const card = () => [...document.querySelectorAll('section')].find((x) => x.querySelector('h2')?.textContent === 'Video');
    const buttons = () => [...card()!.querySelectorAll('button')].map((b) => [b.textContent, b.hasAttribute('disabled')]);

    it('offers a writer of a draft "Buat video" for each aspect not made yet, reading the renders and the switch', async () => {
      await show(StoryboardPage({ params: params() }));
      expect(card()!.textContent).toContain('Video 9:16');
      expect(card()!.textContent).toContain('Video 16:9');
      expect(card()!.textContent).toContain('Belum dibuat');
      expect(card()!.querySelector('form input[name="id"]')!.getAttribute('value')).toBe(ID);
      expect(buttons()).toEqual([['Buat video', false]]);
      expect(rendersOf).toHaveBeenCalledWith(db, ID);
      expect(isSwitchedOff).toHaveBeenCalledWith(db, 'video:render');
    });

    it('plays what is made and offers nothing more once every aspect is made from the current frames', async () => {
      rendersOf.mockResolvedValue([{ aspect: 'VERTICAL', latest: done('VERTICAL'), done: done('VERTICAL') }, { aspect: 'WIDE', latest: done('WIDE'), done: done('WIDE') }]);
      await show(StoryboardPage({ params: params() }));
      expect(card()!.querySelectorAll('video')).toHaveLength(2);
      expect(card()!.textContent).toContain('Video dari naskah dan klip terbaru sudah ada.');
      expect(buttons()).toEqual([]);
    });

    it('disables "Buat video" while the switch is on, also when every aspect is made (pressing it would be refused so)', async () => {
      isSwitchedOff.mockResolvedValueOnce(true);
      await show(StoryboardPage({ params: params() }));
      expect(card()!.textContent).toContain('Pembuatan video sedang dihentikan pengelola.');
      expect(buttons()).toEqual([['Buat video', true]]);
      rendersOf.mockResolvedValue([{ aspect: 'VERTICAL', latest: done('VERTICAL'), done: done('VERTICAL') }, { aspect: 'WIDE', latest: done('WIDE'), done: done('WIDE') }]);
      isSwitchedOff.mockResolvedValueOnce(true);
      await show(StoryboardPage({ params: params() }));
      expect(card()!.querySelectorAll('video')).toHaveLength(2);
      expect(card()!.textContent).toContain('Pembuatan video sedang dihentikan pengelola.');
      expect(card()!.textContent).not.toContain('Video dari naskah dan klip terbaru sudah ada.');
      expect(buttons()).toEqual([['Buat video', true]]);
    });

    it('fetches the page again every 15 s while a render waits or runs, for a reader too, and stops once all ended', async () => {
      const running = { id: R, aspect: 'WIDE', status: 'RUNNING', errorCode: null, current: true };
      rendersOf.mockResolvedValue([{ aspect: 'VERTICAL', latest: done('VERTICAL'), done: done('VERTICAL') }, { aspect: 'WIDE', latest: running, done: null }]);
      await show(StoryboardPage({ params: params() }));
      expect(card()!.querySelector('[data-refresh]')!.getAttribute('data-refresh')).toBe('15');
      access.mockResolvedValue(FINANCE);
      await show(StoryboardPage({ params: params() }));
      expect(card()!.querySelector('[data-refresh]')).not.toBeNull();
      rendersOf.mockResolvedValue([{ aspect: 'VERTICAL', latest: done('VERTICAL'), done: done('VERTICAL') }, { aspect: 'WIDE', latest: { ...running, status: 'FAILED', errorCode: 'STALLED' }, done: null }]);
      await show(StoryboardPage({ params: params() }));
      expect(card()!.querySelector('[data-refresh]')).toBeNull();
    });

    it('shows a reader, and a writer of a submitted post, the videos but no button; the switch is not read for them', async () => {
      rendersOf.mockResolvedValue([{ aspect: 'VERTICAL', latest: done('VERTICAL'), done: done('VERTICAL') }]);
      access.mockResolvedValue(FINANCE);
      await show(StoryboardPage({ params: params() }));
      expect(card()!.querySelector('video')!.getAttribute('src')).toBe(`/api/video/${ID}/renders/${R}`);
      expect(buttons()).toEqual([]);
      access.mockResolvedValue({ kind: 'ok', read: true, manage: false, stop: false, role: 'MARKETING' });
      db.contentItem.findUnique.mockResolvedValue(row({ status: 'PENDING' }));
      await show(StoryboardPage({ params: params() }));
      expect(buttons()).toEqual([]);
      expect(card()!.querySelector('a[download]')).toBeNull();
      expect(isSwitchedOff).not.toHaveBeenCalled();
    });

    it('offers "Unduh MP4" to a writer once the post is approved or published, never to a reader', async () => {
      rendersOf.mockResolvedValue([{ aspect: 'VERTICAL', latest: done('VERTICAL'), done: done('VERTICAL') }]);
      for (const status of ['APPROVED', 'TAYANG']) {
        db.contentItem.findUnique.mockResolvedValue(row({ status }));
        await show(StoryboardPage({ params: params() }));
        expect(card()!.querySelector('a[download]')!.getAttribute('href')).toBe(`/api/video/${ID}/renders/${R}?download=1`);
      }
      access.mockResolvedValue(FINANCE);
      await show(StoryboardPage({ params: params() }));
      expect(card()!.querySelector('a[download]')).toBeNull();
    });

    it('shows a writer of a draft whose frames cannot be built a disabled "Buat video"; a reader no card', async () => {
      db.contentItem.findUnique.mockResolvedValue(row({ status: 'DRAFT', videoAsset: { durationSec: 20, aspect: 'VERTICAL', shotList: 'Adegan 1: pembuka', onScreenText: '', frames: null } }));
      await show(StoryboardPage({ params: params() }));
      expect(card()!.textContent).toContain('Frame naskah ini belum tersusun, jadi videonya belum bisa dibuat.');
      expect(buttons()).toEqual([['Buat video', true]]);
      expect(rendersOf).not.toHaveBeenCalled();
      access.mockResolvedValue(FINANCE);
      await show(StoryboardPage({ params: params() }));
      expect(card()).toBeUndefined();
    });

    it('is not there, and reads nothing, while VIDEO_RENDER_ENABLED is off', async () => {
      vi.stubEnv('VIDEO_RENDER_ENABLED', '');
      await show(StoryboardPage({ params: params() }));
      expect(card()).toBeUndefined();
      expect(rendersOf).not.toHaveBeenCalled();
      expect(isSwitchedOff).not.toHaveBeenCalled();
    });

    it('tells what "Buat video" did', async () => {
      const said = (query: Record<string, string>) => show(StoryboardPage({ params: params(), searchParams: Promise.resolve(query) }));
      expect(await said({ ok: 'RENDER_QUEUED' })).toContain('Video masuk antrean.');
      expect(await said({ e: 'RENDER_BUSY' })).toContain('Video naskah ini sedang dibuat. Tunggu sampai selesai.');
      expect(await said({ e: 'NO_STPW' })).toContain('Nomor STPW yang disetujui belum ada untuk tanggal tayang ini');
      expect(await said({ e: 'QUOTA' })).toContain('Ruang video penuh (20 GB).');
      expect(await said({ e: 'SWITCHED_OFF' })).toContain('Pembuatan video sedang dihentikan pengelola.');
      expect(await said({ e: 'NOT_RENDERER' })).toContain('Peran Anda tidak boleh membuat video.');
    });
  });

  it('shows the gate, and no frames, to a role without access', async () => {
    access.mockResolvedValue({ kind: 'none' });
    const text = await show(StoryboardPage({ params: params() }));
    expect(text).not.toContain('Frame 9:16');
    expect(db.contentItem.findUnique).not.toHaveBeenCalled();
  });
});
