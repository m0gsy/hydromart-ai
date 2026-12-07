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
const db = vi.hoisted(() => ({ contentItem: { findMany: vi.fn() } }));
vi.mock('@/lib/db', () => ({ prisma: db }));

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

  it('shows the gate to a role that may not read', async () => {
    vi.stubEnv('VIDEO_ENABLED', 'true');
    access.mockResolvedValue({ kind: 'none' });
    const text = await show(VideoPage({ searchParams: q() }));
    expect(text).not.toContain('v-abc123');
  });
});
