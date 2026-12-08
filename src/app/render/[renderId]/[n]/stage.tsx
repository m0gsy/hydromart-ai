'use client';
// Tahap 1 (owner, 8 Dec 2026): the render page loads once per frame and the worker moves its time. window.__hmSeek(t, w)
// draws the frame at `t` ms of its motion with word `w` of its subtitle lit (-1: none), and resolves once that picture is on
// screen (two animation frames after React has drawn it). Anything that is not such a pair is refused, so the shot fails
// rather than showing the wrong word.
import { useEffect, useState } from 'react';
import { flushSync } from 'react-dom';

import { StoryFrame } from '@/components/storyboard';
import type { Frame } from '@/lib/video/frames';
import { subtitleParts } from '@/lib/video/timeline';

declare global {
  interface Window {
    __hmSeek?: (t: number, w: number) => Promise<true>;
  }
}

export function RenderStage({ frame, stpw, opening, transparent, t }: { frame: Frame; stpw: string | null; opening: boolean; transparent: boolean; t: number }) {
  const [at, setAt] = useState({ t, lit: -1 });
  useEffect(() => {
    const words = subtitleParts(frame.subtitle).filter((p) => p.word).length;
    window.__hmSeek = (ms, w) => {
      if (!(Number.isInteger(ms) && ms >= 0 && ms <= 99_999 && Number.isInteger(w) && w >= -1 && w < words)) return Promise.reject(new Error('not a time and a word of this frame'));
      flushSync(() => setAt({ t: ms, lit: w }));
      return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))));
    };
    return () => {
      delete window.__hmSeek;
    };
  }, [frame.subtitle]);
  return <StoryFrame frame={frame} stpw={stpw} t={at.t} opening={opening} transparent={transparent} lit={at.lit} />;
}
