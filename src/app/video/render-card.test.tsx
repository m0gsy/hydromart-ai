// @vitest-environment jsdom
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

// AI-18d: the "Video" card of a storyboard: the status of each aspect's newest render, the player of its newest finished one,
// "Unduh MP4" of the video of the frames of the moment to a writer of an approved post, and "Buat video" to a writer of a
// draft only when it has something to do.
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
const W = '33333333-3333-4333-8333-333333333333';
const O = '66666666-6666-4666-8666-666666666666';
/** The status lines, in order (each its own polite live region). */
const lines = (b: HTMLElement) => [...b.querySelectorAll('li > p[aria-live="polite"]')].map((p) => p.textContent);
const refreshes = (b: HTMLElement) => b.querySelector('[data-refresh]') !== null;

describe('statusLine', () => {
  it('says Belum dibuat, Antre, Sedang dibuat, Selesai, or Gagal with the reason', () => {
    expect(statusLine(undefined)).toBe('Belum dibuat');
    expect(statusLine(row({ status: 'QUEUED' }))).toBe('Antre');
    expect(statusLine(row({ status: 'RUNNING' }))).toBe('Sedang dibuat');
    expect(statusLine(row())).toBe('Selesai');
    expect(statusLine(row({ status: 'FAILED', errorCode: 'NO_STPW' }))).toBe(`Gagal: ${RENDER_ERROR.NO_STPW}`);
    expect(statusLine(row({ status: 'FAILED', errorCode: 'TTS_CAP' }))).toBe(`Gagal: ${RENDER_ERROR.TTS_CAP}`);
    expect(statusLine(row({ status: 'FAILED', errorCode: 'SOMETHING_NEW' }))).toBe(`Gagal: ${RENDER_ERROR.RENDER_FAILED}`);
    expect(statusLine(row({ status: 'FAILED', errorCode: 'SWITCHED_OFF' }))).toBe(`Gagal: ${RENDER_ERROR.SWITCHED_OFF}`);
  });

  it('says a finished video of older frames is the old version, and reads only its own codes', () => {
    expect(statusLine(row({ current: false }))).toBe('Selesai (versi lama)');
    for (const errorCode of ['constructor', 'toString', '__proto__', null]) expect(statusLine(row({ status: 'FAILED', errorCode }))).toBe(`Gagal: ${RENDER_ERROR.RENDER_FAILED}`);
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

  it('shows the older video while a new one is made, without "Unduh MP4" (it is not of these frames), and waits', () => {
    const old = row({ id: O, current: false });
    const b = card({ views: [view(row({ status: 'RUNNING' }), old)], make: true, download: true });
    expect(lines(b)).toEqual(['Sedang dibuat']);
    expect(b.textContent).toContain('Video ini dibuat dari naskah atau klip sebelumnya.');
    expect([...b.querySelectorAll('video')].map((v) => v.getAttribute('src'))).toEqual([`/api/video/${C}/renders/${O}`]);
    expect(b.querySelector('a[download]')).toBeNull();
    expect(buttons(b)).toEqual([['Buat video', true]]);
    expect(b.textContent).toContain(RENDER_REQUEST_ERROR.RENDER_BUSY);
    expect(refreshes(b)).toBe(true);
  });

  it('offers "Buat video" while one aspect is being made and another has none, and after a failure with no video', () => {
    let b = card({ aspects: ['VERTICAL', 'WIDE'], views: [view(row({ status: 'RUNNING' }))], make: true });
    expect(lines(b)).toEqual(['Sedang dibuat', 'Belum dibuat']);
    expect(buttons(b)).toEqual([['Buat video', false]]);
    expect(refreshes(b)).toBe(true);
    b = card({ views: [view(row({ status: 'FAILED', errorCode: 'STALLED' }))], make: true });
    expect(lines(b)).toEqual([`Gagal: ${RENDER_ERROR.STALLED}`]);
    expect(b.querySelector('video')).toBeNull();
    expect(buttons(b)).toEqual([['Buat video', false]]);
    expect(refreshes(b)).toBe(false);
  });

  it('lists a render still waiting or running of an aspect the frames no longer have, by its status only', () => {
    const wide = (status: RenderRow['status']) => view(row({ id: W, aspect: 'WIDE', status, current: false }));
    let b = card({ views: [view(row()), wide('RUNNING')], download: true });
    expect([...b.querySelectorAll('li > p.type-label')].map((p) => p.textContent)).toEqual(['Video 9:16', 'Video 16:9']);
    expect(lines(b)).toEqual(['Selesai', 'Sedang dibuat']);
    expect(b.textContent).toContain('Ukuran ini sudah tidak ada di frame naskah');
    expect([...b.querySelectorAll('video')].map((v) => v.getAttribute('aria-label'))).toEqual(['Video 9:16']);
    expect([...b.querySelectorAll('a[download]')].map((a) => a.textContent)).toEqual(['Unduh MP4 9:16']);
    expect(refreshes(b)).toBe(true);
    b = card({ views: [view(row()), wide('QUEUED')] });
    expect(lines(b)).toEqual(['Selesai', 'Antre']);
    // One that ended is not listed; nothing is left to wait for.
    for (const status of ['DONE', 'FAILED'] as const) {
      b = card({ views: [view(row()), wide(status)] });
      expect(lines(b)).toEqual(['Selesai']);
      expect(b.querySelectorAll('video')).toHaveLength(1);
      expect(refreshes(b)).toBe(false);
    }
  });

  it('says the newest video was removed from the server once its file is purged, or tells of the older one played instead', () => {
    const newest = row();
    let b = card({ views: [{ aspect: 'VERTICAL', latest: newest, done: null }], make: true });
    expect(lines(b)).toEqual(['Sudah dihapus dari server']);
    expect(b.querySelector('video')).toBeNull();
    expect(buttons(b)).toEqual([['Buat video', false]]);
    // An older video kept: its own line over its player, its note when it is of older frames, "Unduh MP4" when it is not.
    b = card({ views: [{ aspect: 'VERTICAL', latest: newest, done: row({ id: O, current: false }) }], download: true, make: true });
    expect(lines(b)).toEqual(['Selesai (versi lama)']);
    expect(b.textContent).toContain('Video ini dibuat dari naskah atau klip sebelumnya.');
    expect([...b.querySelectorAll('video')].map((v) => v.getAttribute('src'))).toEqual([`/api/video/${C}/renders/${O}`]);
    expect(b.querySelector('a[download]')).toBeNull();
    expect(buttons(b)).toEqual([['Buat video', false]]);
    b = card({ views: [{ aspect: 'VERTICAL', latest: newest, done: row({ id: O }) }], download: true, make: true });
    expect(lines(b)).toEqual(['Selesai']);
    expect(b.querySelector('a[download]')!.getAttribute('href')).toBe(`/api/video/${C}/renders/${O}?download=1`);
    expect(buttons(b)).toEqual([]);
  });

  it('never says removed while the newest render waits, runs or failed, or is the video played', () => {
    // The older video played is of older frames, or of the frames of the moment again (A to B to A).
    for (const older of [row({ id: O, current: false }), row({ id: O })]) {
      for (const [latest, said] of [
        [row({ status: 'QUEUED' }), 'Antre'],
        [row({ status: 'RUNNING' }), 'Sedang dibuat'],
        [row({ status: 'FAILED', errorCode: 'CLIP_BAD' }), `Gagal: ${RENDER_ERROR.CLIP_BAD}`],
      ] as const) {
        expect(lines(card({ views: [{ aspect: 'VERTICAL', latest, done: older }] })), `${latest.status} over current ${older.current}`).toEqual([said]);
      }
    }
    expect(lines(card({ views: [view(row())] }))).toEqual(['Selesai']);
    expect(lines(card({ views: [view(row({ current: false }))] }))).toEqual(['Selesai (versi lama)']);
  });

  it('gives the switch as the reason first, as the server reads it first: over made videos and over frames that cannot be read', () => {
    let b = card({ views: [view(row())], make: true, stopped: true });
    expect(b.textContent).toContain(RENDER_ERROR.SWITCHED_OFF);
    expect(b.textContent).not.toContain(RENDER_REQUEST_ERROR.RENDER_CURRENT);
    expect(buttons(b)).toEqual([['Buat video', true]]);
    b = card({ make: true, aspects: [], stopped: true });
    expect(b.textContent).toContain(RENDER_ERROR.SWITCHED_OFF);
    expect(b.textContent).not.toContain(RENDER_REQUEST_ERROR.RENDER_NO_FRAMES);
    expect(buttons(b)).toEqual([['Buat video', true]]);
  });

  it('ties the disabled "Buat video" to the reason it is disabled, and keeps the list itself quiet', () => {
    const b = card({ make: true, stopped: true });
    const button = b.querySelector('button')!;
    const why = b.querySelector(`#${button.getAttribute('aria-describedby')}`)!;
    expect(why.textContent).toBe(RENDER_ERROR.SWITCHED_OFF);
    expect(b.querySelector('ul')!.hasAttribute('aria-live')).toBe(false);
    expect(lines(b)).toEqual(['Belum dibuat']);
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
