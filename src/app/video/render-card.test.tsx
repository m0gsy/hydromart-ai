// @vitest-environment jsdom
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

// AI-18d: the "Video" card of a storyboard: the status of each aspect's newest render, the player of its newest finished one,
// "Unduh MP4" to a writer of an approved post, and "Buat video" to a writer of a draft only when it has something to do.
const renderAction = vi.hoisted(() => vi.fn());
vi.mock('./actions', () => ({ renderAction }));
vi.mock('./auto-refresh', () => ({ AutoRefresh: ({ seconds }: { seconds: number }) => <i data-refresh={seconds} /> }));

import type { RenderRow, RenderView } from '@/lib/video/render';
import { RENDER_ERROR, RENDER_REQUEST_ERROR } from '@/lib/video/render-copy';

import { RenderCard, statusLine } from './render-card';

const C = '22222222-2222-4222-8222-222222222222';
const row = (over: Partial<RenderRow> = {}): RenderRow => ({ id: '11111111-1111-4111-8111-111111111111', aspect: 'VERTICAL', status: 'DONE', errorCode: null, current: true, ...over });
const view = (latest: RenderRow, done: RenderRow | null = latest.status === 'DONE' ? latest : null): RenderView => ({ aspect: latest.aspect, latest, done });
const card = (p: Partial<Parameters<typeof RenderCard>[0]> = {}) => {
  document.body.innerHTML = renderToStaticMarkup(<RenderCard contentId={C} aspects={['VERTICAL']} views={[]} make={false} download={false} stopped={false} {...p} />);
  return document.body;
};
const buttons = (b: HTMLElement) => [...b.querySelectorAll('button')].map((x) => [x.textContent, x.hasAttribute('disabled')]);

describe('statusLine', () => {
  it('says Belum dibuat, Antre, Sedang dibuat, Selesai, or Gagal with the reason', () => {
    expect(statusLine(undefined)).toBe('Belum dibuat');
    expect(statusLine(row({ status: 'QUEUED' }))).toBe('Antre');
    expect(statusLine(row({ status: 'RUNNING' }))).toBe('Sedang dibuat');
    expect(statusLine(row())).toBe('Selesai');
    expect(statusLine(row({ status: 'FAILED', errorCode: 'NO_STPW' }))).toBe(`Gagal: ${RENDER_ERROR.NO_STPW}`);
    expect(statusLine(row({ status: 'FAILED', errorCode: 'TTS_CAP' }))).toBe(`Gagal: ${RENDER_ERROR.TTS_CAP}`);
    expect(statusLine(row({ status: 'FAILED', errorCode: 'SOMETHING_NEW' }))).toBe(`Gagal: ${RENDER_ERROR.RENDER_FAILED}`);
  });
});

describe('RenderCard', () => {
  it('offers "Buat video" to a writer of a draft whose video is not made yet', () => {
    const b = card({ make: true });
    expect(b.textContent).toContain('Video 9:16');
    expect(b.textContent).toContain('Belum dibuat');
    expect(b.querySelector('form input[name="id"]')!.getAttribute('value')).toBe(C);
    expect(buttons(b)).toEqual([['Buat video', false]]);
    expect(b.querySelector('video')).toBeNull();
  });

  it('plays the newest finished video of each aspect, and says when it is of older words or clips', () => {
    const wide = row({ id: '33333333-3333-4333-8333-333333333333', aspect: 'WIDE', current: false });
    const b = card({ aspects: ['VERTICAL', 'WIDE'], views: [view(row()), view(row({ id: '44444444-4444-4444-8444-444444444444', aspect: 'WIDE', status: 'FAILED', errorCode: 'CLIP_BAD' }), wide)], make: true });
    const players = [...b.querySelectorAll('video')];
    expect(players.map((v) => v.getAttribute('src'))).toEqual([`/api/video/${C}/renders/11111111-1111-4111-8111-111111111111`, `/api/video/${C}/renders/${wide.id}`]);
    expect(players.map((v) => v.getAttribute('aria-label'))).toEqual(['Video 9:16', 'Video 16:9']);
    expect(b.textContent).toContain(`Gagal: ${RENDER_ERROR.CLIP_BAD}`);
    expect(b.textContent).toContain('Video ini dibuat dari naskah atau klip sebelumnya.');
    // The 16:9 one is of older frames, so there is something to make.
    expect(buttons(b)).toEqual([['Buat video', false]]);
  });

  it('says the video is there and offers no button when every aspect is made from the current frames', () => {
    const b = card({ views: [view(row())], make: true });
    expect(b.textContent).toContain(RENDER_REQUEST_ERROR.RENDER_CURRENT);
    expect(buttons(b)).toEqual([]);
  });

  it('disables "Buat video" while the only stale aspect is being made, and fetches the page again every 15 s', () => {
    const b = card({ views: [view(row({ status: 'RUNNING' }))], make: true });
    expect(b.textContent).toContain('Sedang dibuat');
    expect(b.textContent).toContain(RENDER_REQUEST_ERROR.RENDER_BUSY);
    expect(buttons(b)).toEqual([['Buat video', true]]);
    expect(b.querySelector('[data-refresh]')!.getAttribute('data-refresh')).toBe('15');
    expect(card({ views: [view(row({ status: 'QUEUED' }))] }).querySelector('[data-refresh]')).not.toBeNull();
    expect(card({ views: [view(row())] }).querySelector('[data-refresh]')).toBeNull();
  });

  it('disables "Buat video" while the switch is on, and while the frames cannot be read', () => {
    let b = card({ make: true, stopped: true });
    expect(b.textContent).toContain(RENDER_ERROR.SWITCHED_OFF);
    expect(buttons(b)).toEqual([['Buat video', true]]);
    b = card({ make: true, aspects: [] });
    expect(b.textContent).toContain(RENDER_REQUEST_ERROR.RENDER_NO_FRAMES);
    expect(buttons(b)).toEqual([['Buat video', true]]);
    expect(b.querySelector('ul')).toBeNull();
  });

  it('shows a reader the status and the player, never a button; "Unduh MP4" only when download is given', () => {
    let b = card({ views: [view(row())] });
    expect(buttons(b)).toEqual([]);
    expect(b.querySelector('a[download]')).toBeNull();
    b = card({ views: [view(row())], download: true });
    const a = b.querySelector('a[download]')!;
    expect(a.getAttribute('href')).toBe(`/api/video/${C}/renders/11111111-1111-4111-8111-111111111111?download=1`);
    expect(a.textContent).toBe('Unduh MP4 9:16');
  });
});
