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
const db = vi.hoisted(() => ({ contentItem: { findUnique: vi.fn() }, claim: { findFirst: vi.fn(async () => null) } }));
vi.mock('@/lib/db', () => ({ prisma: db }));

import { SAMPLE_FRAMES } from '../../kit/storyboard-sample';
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

  it('shows the gate, and no frames, to a role without access', async () => {
    access.mockResolvedValue({ kind: 'none' });
    const text = await show(StoryboardPage({ params: params() }));
    expect(text).not.toContain('Frame 9:16');
    expect(db.contentItem.findUnique).not.toHaveBeenCalled();
  });
});
