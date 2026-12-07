// @vitest-environment jsdom
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// AI-18d: the page the render worker shoots: 404 while render is off and for any query it does not take, else the frame of
// the render's snapshot (renderPageFrame checks the token and the RUNNING row) at the size of its aspect, at t ms.
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NOT_FOUND');
  },
}));
const db = vi.hoisted(() => ({}));
vi.mock('@/lib/db', () => ({ prisma: db }));
const renderPageFrame = vi.hoisted(() => vi.fn());
vi.mock('@/lib/video/render', async (orig) => ({ ...(await orig<typeof import('@/lib/video/render')>()), renderPageFrame }));

import type { Frame } from '@/lib/video/frames';

import RenderFramePage, { metadata } from './page';

const R = '11111111-1111-4111-8111-111111111111';
const K = 'fixture-token-for-tests-only-00000000000000';
const OPEN: Frame = { n: 1, name: 'Pembuka', startSec: 0, endSec: 4, subtitle: 'Ingin punya depot sendiri?', motion: [], aspect: 'VERTICAL', screen: { headline: 'Depot air minum isi ulang' } };
const page = (q: Record<string, string | undefined>, n = '1') => RenderFramePage({ params: Promise.resolve({ renderId: R, n }), searchParams: Promise.resolve(q) });
async function show(q: Record<string, string | undefined>) {
  document.body.innerHTML = renderToStaticMarkup(<>{await page(q)}</>);
  return document.body;
}

describe('/render/<render>/<n>', () => {
  beforeEach(() => {
    vi.stubEnv('VIDEO_ENABLED', 'true');
    vi.stubEnv('VIDEO_RENDER_ENABLED', 'true');
    renderPageFrame.mockResolvedValue({ frame: OPEN, opening: true, stpw: null });
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.clearAllMocks();
  });

  it('is 404 while render is off, before anything is read', async () => {
    vi.stubEnv('VIDEO_RENDER_ENABLED', '');
    await expect(page({ k: K })).rejects.toThrow('NOT_FOUND');
    expect(renderPageFrame).not.toHaveBeenCalled();
  });

  it('is 404 for a t or clip it does not take, and without a token, before anything is read', async () => {
    for (const q of [{ k: K, t: 'x' }, { k: K, t: '-1' }, { k: K, t: '1.5' }, { k: K, t: '007' }, { k: K, t: '100000' }, { k: K, clip: '2' }, { k: K, clip: 'true' }, {}]) {
      await expect(page(q)).rejects.toThrow('NOT_FOUND');
    }
    expect(renderPageFrame).not.toHaveBeenCalled();
  });

  it('is 404 when renderPageFrame finds no frame (wrong token, a render not running, no such frame)', async () => {
    renderPageFrame.mockResolvedValue(null);
    await expect(page({ k: K, t: '0' })).rejects.toThrow('NOT_FOUND');
    expect(renderPageFrame).toHaveBeenCalledWith(db, R, '1', K);
  });

  it('draws the frame at the full size of its aspect, at t, on paper (clip=0 or none)', async () => {
    const body = await show({ k: K, t: '0', clip: '0' });
    const main = body.querySelector('main')!;
    expect(main.getAttribute('style')).toBe('width:1080px;height:1920px');
    expect(body.querySelector('style')).toBeNull();
    const frame = body.querySelector('[role="img"]')!;
    expect(frame.className).toContain('bg-paper');
    expect(frame.querySelector('svg[preserveAspectRatio="none"]')!.getAttribute('style')).toBe('opacity:0;transform:translateX(-30.000%)');
    renderPageFrame.mockResolvedValue({ frame: { ...OPEN, aspect: 'WIDE' }, opening: true, stpw: null });
    expect((await show({ k: K })).querySelector('main')!.getAttribute('style')).toBe('width:1920px;height:1080px');
  });

  it('without t draws the end of every motion; with clip=1 leaves the page and the frame without a background', async () => {
    expect((await show({ k: K })).querySelector('[style*="opacity"]')).toBeNull();
    const body = await show({ k: K, t: '0', clip: '1' });
    expect(body.querySelector('style')!.textContent).toBe('html,body{background:transparent}');
    expect(body.querySelector('[role="img"]')!.className).not.toContain('bg-paper');
  });

  it('passes no token on: no referrer from this page', () => {
    expect(metadata.referrer).toBe('no-referrer');
  });
});
