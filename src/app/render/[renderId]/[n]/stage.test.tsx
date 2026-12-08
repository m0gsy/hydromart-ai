// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { Frame } from '@/lib/video/frames';

import { RenderStage } from './stage';

// Tahap 1: the render page's clock. The worker loads the page once per frame and moves it with window.__hmSeek(t, w); the
// picture must show that time and that word before the promise resolves, and anything that is not a time and a word of this
// frame is refused (the shot then fails rather than showing a wrong word).
const BODY: Frame = { n: 2, name: 'Isi', startSec: 0, endSec: 4, subtitle: 'Air diisi di depan Anda.', motion: [], aspect: 'VERTICAL' };
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('RenderStage', () => {
  let host: HTMLDivElement;
  let root: Root;
  beforeEach(async () => {
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    await act(async () => root.render(<RenderStage frame={BODY} stpw={null} opening={false} transparent={false} t={800} />));
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });
  const lit = () => [...host.querySelectorAll('[data-word]')].filter((w) => w.className.includes('bg-data')).map((w) => w.textContent);

  it('starts with no word lit and draws the word and time it is moved to before it resolves', async () => {
    expect(lit()).toEqual([]);
    expect(typeof window.__hmSeek).toBe('function');
    let done: Promise<true> | undefined;
    act(() => {
      done = window.__hmSeek!(100, 3);
    });
    // Drawn at once (flushSync); the promise waits for two animation frames.
    expect(lit()).toEqual(['depan']);
    await expect(act(async () => done)).resolves.toBe(true);
    act(() => void window.__hmSeek!(1000, -1));
    expect(lit()).toEqual([]);
  });

  it('refuses a time or a word this frame does not have, and keeps what it drew', async () => {
    act(() => void window.__hmSeek!(0, 0));
    for (const [t, w] of [
      [-1, 0],
      [100_000, 0],
      [0.5, 0],
      [0, 5],
      [0, -2],
      [0, 1.5],
      [Number.NaN, 0],
    ] as const) {
      await expect(window.__hmSeek!(t, w), `${t} ${w}`).rejects.toThrow('not a time and a word of this frame');
    }
    expect(lit()).toEqual(['Air']);
  });

  it('takes its hook away when it goes', () => {
    act(() => root.unmount());
    expect(window.__hmSeek).toBeUndefined();
    root = createRoot(host);
  });
});
