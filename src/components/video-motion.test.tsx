// @vitest-environment jsdom
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

// AI-18d: the motion of a frame on the render page (plan section 2.2), driven by `t` in ms, and the storyboard unchanged
// without it.
import type { Frame } from '@/lib/video/frames';

import { StoryFrame, Storyboard } from './storyboard';
import { MOTION_END, progress, rise, stepSpan } from './video';

const OPEN: Frame = { n: 1, name: 'Pembuka', startSec: 0, endSec: 4, subtitle: 'Ingin punya depot sendiri?', motion: [], aspect: 'VERTICAL', screen: { headline: 'Depot air minum isi ulang', steps: ['Satu', 'Dua', 'Tiga', 'Empat', 'Lima'] } };
const BODY: Frame = { ...OPEN, n: 2, name: 'Isi', screen: { headline: 'Air diisi di depan Anda' } };
const CLOSE: Frame = { n: 3, name: 'Penutup', startSec: 8, endSec: 10, subtitle: 'Jadwalkan konsultasi.', motion: [], aspect: 'VERTICAL', closing: true };

// The frame itself (React puts a preload of the logo before the closing frame).
const draw = (node: React.ReactElement) => {
  document.body.innerHTML = renderToStaticMarkup(node);
  return document.body.querySelector('[role="img"]') as HTMLElement;
};
const styleOf = (el: Element | null | undefined) => (el as HTMLElement | null)?.getAttribute('style') ?? null;
const waves = (root: Element) => root.querySelector('svg[preserveAspectRatio="none"]');
const headline = (root: Element) => [...root.querySelectorAll('p')].find((p) => p.textContent === OPEN.screen!.headline || p.textContent === BODY.screen!.headline);
const button = (root: Element) => [...root.querySelectorAll('p')].find((p) => p.textContent === 'Jadwalkan konsultasi');

describe('progress, rise and stepSpan', () => {
  it('eases out from 0 to 1 between its two times, and is the end without t', () => {
    expect(progress(undefined, 0, 800)).toBe(1);
    expect(progress(-5, 0, 800)).toBe(0);
    expect(progress(0, 150, 750)).toBe(0);
    expect(progress(400, 0, 800)).toBe(0.875);
    expect(progress(800, 0, 800)).toBe(1);
    expect(progress(5000, 0, 800)).toBe(1);
  });

  it('adds no style at the end, so a still frame is as before', () => {
    expect(rise(1)).toBeUndefined();
    expect(rise(0)).toEqual({ opacity: 0, transform: 'translateY(12.000%)' });
  });

  it('brings steps in 0.12 s apart, 0.4 s each, and up to 8 of them closer so the last is in by 0.8 s', () => {
    expect(stepSpan(0, 1)).toEqual([0, 400]);
    expect(stepSpan(3, 4)).toEqual([360, 760]);
    expect(stepSpan(4, 5)).toEqual([400, 800]);
    const [, end] = stepSpan(7, 8);
    expect(end).toBeCloseTo(MOTION_END, 9);
    for (let n = 1; n <= 8; n += 1) expect(stepSpan(n - 1, n)[1]).toBeLessThanOrEqual(MOTION_END + 1e-9);
  });
});

describe('a frame on the render page', () => {
  it('without t is the storyboard card as it was: rounded, bordered, on paper, nothing moving', () => {
    for (const f of [OPEN, BODY, CLOSE]) {
      const root = draw(<StoryFrame frame={f} stpw="STPW 1" />);
      expect(root.className).toContain('rounded-hm border border-rule bg-paper');
      expect(root.className).toContain('max-w-full');
      expect(root.querySelector('[style*="opacity"]')).toBeNull();
    }
  });

  it('without t, the only inline styles are the subtitle size box and, on the storyboard, the timing bar widths', () => {
    const styles = (root: Element) => [...root.querySelectorAll('[style]')].map((el) => el.getAttribute('style'));
    for (const f of [OPEN, BODY, CLOSE]) {
      for (const zones of [false, true]) expect(styles(draw(<StoryFrame frame={f} zones={zones} stpw="STPW 1" />))).toEqual([expect.stringMatching(/^font-size:[0-9.]+cqw$/)]);
    }
    document.body.innerHTML = renderToStaticMarkup(<Storyboard frames={[OPEN, { ...BODY, startSec: 4, endSec: 8 }, CLOSE]} durationSec={10} stpw="STPW 1" />);
    const all = styles(document.body);
    expect(all.filter((s) => /^font-size:[0-9.]+cqw$/.test(s!))).toHaveLength(3);
    expect(all.filter((s) => !/^font-size:[0-9.]+cqw$/.test(s!))).toEqual(['width:40%', 'width:40%', 'width:20%']);
  });

  it('with t is full width, without border or corners, on paper unless a clip plays behind it', () => {
    const root = draw(<StoryFrame frame={BODY} t={0} />);
    expect(root.className).toContain('w-full');
    expect(root.className).toContain('bg-paper');
    expect(root.className).not.toMatch(/rounded-hm|border/);
    expect(draw(<StoryFrame frame={BODY} t={0} transparent />).className).not.toContain('bg-paper');
    expect(draw(<StoryFrame frame={CLOSE} t={0} transparent />).className).not.toContain('bg-paper');
  });

  it('over a clip, every word but the subtitle sits on a paper box, and only over a clip', () => {
    const onPaper = (el: Element | null | undefined) => el!.className.split(' ').includes('bg-paper');
    const wide = { ...OPEN, aspect: 'WIDE' as const, screen: { ...OPEN.screen!, note: 'Biaya paket di prospektus' } };
    for (const f of [OPEN, wide, { ...wide, aspect: 'SQUARE' as const }]) {
      for (const transparent of [true, false]) {
        const root = draw(<StoryFrame frame={f} t={MOTION_END} opening transparent={transparent} />);
        expect(onPaper(headline(root))).toBe(transparent);
        expect([...root.querySelectorAll('li')].map(onPaper)).toEqual(Array(5).fill(transparent));
        const note = [...root.querySelectorAll('p')].find((p) => p.textContent === wide.screen.note);
        if (f !== OPEN) expect(onPaper(note)).toBe(transparent);
      }
    }
    const card = (root: Element) => button(root)!.closest('.bg-paper');
    const over = draw(<StoryFrame frame={CLOSE} t={MOTION_END} stpw="STPW 1" transparent />);
    expect(card(over)!.textContent).toBe('depothydromart.idJadwalkan konsultasiatau Lanjut di WhatsAppPT Indowater Air Minum. STPW 1');
    expect(card(over)!.querySelector('img')).not.toBeNull();
    // Without a clip the only paper is the frame itself.
    const still = draw(<StoryFrame frame={CLOSE} t={MOTION_END} stpw="STPW 1" />);
    expect(card(still)).toBe(still);
  });

  it('starts a headline alone higher in 1:1 than in 9:16, where the frame is not tall enough for it and its subtitle', () => {
    const place = (aspect: Frame['aspect']) => headline(draw(<StoryFrame frame={{ ...BODY, aspect }} t={MOTION_END} />))!.parentElement!.className;
    expect(place('VERTICAL')).toContain('pt-[56cqw]');
    expect(place('SQUARE')).toContain('pt-[20cqw]');
  });

  it('the opening frame: the waves slide in, the headline fades up from 0.15 s, the steps come in one by one', () => {
    let root = draw(<StoryFrame frame={OPEN} t={0} opening />);
    expect(styleOf(waves(root))).toBe('opacity:0;transform:translateX(-30.000%)');
    expect(styleOf(headline(root))).toBe('opacity:0;transform:translateY(12.000%)');
    expect([...root.querySelectorAll('li')].map((li) => li.getAttribute('style'))).toEqual(Array(5).fill('opacity:0;transform:translateY(12.000%)'));
    root = draw(<StoryFrame frame={OPEN} t={450} opening />);
    expect(Number(/opacity:([0-9.]+)/.exec(styleOf(headline(root))!)![1])).toBeCloseTo(0.875, 6);
    // The last of five steps is the one still coming in.
    expect(styleOf(root.querySelectorAll('li')[0])).toBeNull();
    expect(styleOf(root.querySelectorAll('li')[4])).toMatch(/^opacity:0\.[0-9]+/);
    root = draw(<StoryFrame frame={OPEN} t={MOTION_END} opening />);
    expect(root.querySelector('[style*="opacity"]')).toBeNull();
    // The last shot the worker takes (23/30 s) is the end to the eye.
    root = draw(<StoryFrame frame={OPEN} t={767} opening />);
    for (const el of root.querySelectorAll('[style*="opacity"]')) expect(Number(/opacity:([0-9.]+)/.exec(styleOf(el)!)![1])).toBeGreaterThan(0.99);
  });

  it('any other frame stands still at any t, the closing frame moving only its button from 0.2 s', () => {
    expect(draw(<StoryFrame frame={BODY} t={0} />).querySelector('[style*="opacity"]')).toBeNull();
    expect(draw(<StoryFrame frame={OPEN} t={0} />).querySelector('[style*="opacity"]')).toBeNull();
    let root = draw(<StoryFrame frame={CLOSE} t={100} stpw="STPW 1" />);
    expect(styleOf(button(root))).toBe('opacity:0;transform:translateY(12.000%)');
    expect(styleOf(waves(root))).toBeNull();
    // The approved claim's text as it is (it starts with "STPW "), never "STPW: STPW".
    expect(root.textContent).toContain('PT Indowater Air Minum. STPW 1');
    expect(root.textContent).not.toContain('STPW: STPW');
    expect(draw(<StoryFrame frame={CLOSE} t={100} />).textContent).toContain('PT Indowater Air Minum. STPW: [NOMOR STPW BELUM DIISI]');
    expect(root.querySelectorAll('[style*="opacity"]')).toHaveLength(1);
    root = draw(<StoryFrame frame={CLOSE} t={MOTION_END} stpw="STPW 1" />);
    expect(root.querySelector('[style*="opacity"]')).toBeNull();
  });

  it('lights the word being spoken (Tahap 1): the whole sentence stays, every word its own span, one on the data blue', () => {
    const words = (root: Element) => [...root.querySelectorAll('[data-word]')].map((w) => [w.textContent, w.className.includes('bg-data')]);
    const subtitle = (root: Element) => root.querySelector('[data-word]')?.parentElement;
    let root = draw(<StoryFrame frame={BODY} t={0} lit={2} />);
    expect(words(root)).toEqual([
      ['Ingin', false],
      ['punya', false],
      ['depot', true],
      ['sendiri?', false],
    ]);
    // The sentence reads as before, spaces and all; nothing types in.
    expect(subtitle(root)?.textContent).toBe(BODY.subtitle);
    // None lit, and the closing frame's subtitle the same way.
    root = draw(<StoryFrame frame={BODY} t={0} lit={-1} />);
    expect(words(root).filter(([, on]) => on)).toEqual([]);
    expect(subtitle(root)?.textContent).toBe(BODY.subtitle);
    root = draw(<StoryFrame frame={CLOSE} t={MOTION_END} stpw="STPW 1" lit={1} />);
    expect(words(root)).toEqual([
      ['Jadwalkan', false],
      ['konsultasi.', true],
    ]);
    // The lit word's padding is given back by its margin, so the lines break as without it.
    expect(root.querySelector('.bg-data[data-word]')?.className).toBe('-mx-[0.12em] rounded-[0.2em] bg-data px-[0.12em]');
    // Without lit (the storyboard), the subtitle is plain text as before.
    expect(draw(<StoryFrame frame={BODY} />).querySelector('[data-word]')).toBeNull();
  });

  it('draws no "Dibuat dengan AI" label on any frame (the platform label goes on at upload)', () => {
    for (const f of [OPEN, BODY, CLOSE]) expect(draw(<StoryFrame frame={f} t={0} opening transparent />).textContent).not.toContain('Dibuat dengan AI');
  });
});
