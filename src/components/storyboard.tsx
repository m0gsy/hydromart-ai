// AI-AK7b: the storyboard of a video (Desain Akrab PDF page 18): its frames as cards in the video's aspect, the timing bar
// and the motion notes. Static pictures of data; no video file is made or linked. Server-safe: no hooks of its own.
import type { Frame } from '@/lib/video/frames';

import { ClosingFrame, MOTION_END, OVER_CLIP, progress, rise, Steps, Subtitle, VideoFrame } from './video';

const ORIENTATION = { VERTICAL: 'portrait', WIDE: 'landscape', SQUARE: 'square' } as const;
/** Just above the app buttons (the bottom 420 px of 1080 x 1920); a 16:9 or 1:1 cut keeps a small margin. */
const SUBTITLE_AT = { VERTICAL: 'mb-[40%] px-[1.1em]', WIDE: 'mb-[3%] px-[2em]', SQUARE: 'mb-[3%] px-[1.1em]' } as const;
export const ASPECT_NAME: Record<Frame['aspect'], string> = { VERTICAL: '9:16', WIDE: '16:9', SQUARE: '1:1' };

/** 4 -> "4,0" (the PDF writes seconds with a decimal comma). */
export const sec = (n: number): string => n.toFixed(1).replace('.', ',');

export const ASPECT_TITLE: Record<Frame['aspect'], string> = { VERTICAL: 'Frame 9:16 untuk Reels dan TikTok', WIDE: 'Frame 16:9 untuk YouTube', SQUARE: 'Frame 1:1' };

/**
 * One frame drawn as PDF page 18 shows it: the on-screen part inside the safe zone (the headline, the numbered steps, the
 * line under them), the subtitle at the bottom of the safe zone; the closing frame is the kit's own. Every size is in cqw of
 * the frame, so the text grows and shrinks with it. `stpw` is the registry's STPW text, or null while it is missing.
 * AI-18d: the render page passes `t` (ms), `opening` and `transparent` (plan section 2.2): the opening frame's waves slide in,
 * its headline fades up from 0.15 to 0.75 s and its steps come in one by one; the closing frame's button rises; any other
 * frame stands still (its subtitle whole from the start). Tahap 1: `lit` lights one word of the subtitle (Subtitle).
 * Over a clip (`transparent`) the headline, the steps and the line under them each sit on a paper box (OVER_CLIP).
 */
export function StoryFrame({ frame, zones = false, stpw = null, t, opening = false, transparent, lit }: { frame: Frame; zones?: boolean; stpw?: string | null; t?: number; opening?: boolean; transparent?: boolean; lit?: number }) {
  const orientation = ORIENTATION[frame.aspect];
  if (frame.closing) return <ClosingFrame orientation={orientation} zones={zones} stpw={stpw ?? undefined} subtitle={frame.subtitle} t={t} transparent={transparent} lit={lit} />;
  const at = t === undefined || opening ? t : MOTION_END;
  const s = frame.screen;
  const wide = frame.aspect === 'WIDE';
  const box = transparent ? ` ${OVER_CLIP}` : '';
  // A headline alone sits in the upper middle (its top edge at about a third of the height); steps are centred. In 1:1 it
  // starts at a fifth, so three lines of it and a four-line subtitle still fit above the waves.
  const place = wide ? 'grid flex-1 grid-cols-[45%_1fr] items-start gap-[3cqw] px-[6cqw] pt-[9cqw]' : `flex flex-1 flex-col gap-[2cqw] px-[6cqw] ${s?.steps ? 'justify-center pt-[12cqw]' : frame.aspect === 'SQUARE' ? 'pt-[20cqw]' : 'pt-[56cqw]'}`;
  return (
    <VideoFrame orientation={orientation} zones={zones} t={at} transparent={transparent} label={`Frame ${frame.n}, ${frame.name}: ${[...(s ? [s.headline, ...(s.steps ?? []), s.note] : []), frame.subtitle].filter(Boolean).join(', ')}`}>
      <div className={place}>
        {s?.headline ? (
          <p className={`font-extrabold leading-tight text-ink ${wide ? 'text-[4.5cqw]' : 'text-[9.5cqw]'}${box}`} style={rise(progress(at, 150, 750))}>
            {s.headline}
          </p>
        ) : null}
        {s?.steps ? <Steps className={wide ? 'text-[2.6cqw]' : 'text-[5.5cqw]'} items={s.steps} t={at} overClip={transparent} /> : null}
        {s?.note ? <p className={`font-semibold text-ink ${wide ? 'text-[2.6cqw]' : 'text-[4.5cqw]'}${box}`}>{s.note}</p> : null}
      </div>
      <div className={wide ? 'mb-[7.5%] flex justify-start px-[6cqw] text-[3cqw] [&>p]:mx-0 [&>p]:max-w-[28em]! [&>p]:text-left' : `${SUBTITLE_AT[frame.aspect]} mt-[2cqw] text-[6cqw]`}>
        <Subtitle lit={lit}>{frame.subtitle}</Subtitle>
      </div>
    </VideoFrame>
  );
}

/** The frames of one aspect, in time, as one bar: each frame as wide as it lasts. */
export function TimingBar({ frames, durationSec, label }: { frames: readonly Frame[]; durationSec: number; label: string }) {
  return (
    <ol aria-label={label} className="flex h-12 w-full overflow-hidden rounded-hm border border-rule bg-surface">
      {frames.map((f) => (
        <li
          key={f.n}
          title={`Frame ${f.n}: ${sec(f.startSec)} s.d. ${sec(f.endSec)} detik`}
          style={{ width: `${((f.endSec - f.startSec) / durationSec) * 100}%` }}
          className="type-caption flex min-w-0 items-center justify-center overflow-hidden border-r border-paper bg-info-bg font-bold text-accent last:border-r-0"
        >
          {f.n}
        </li>
      ))}
    </ol>
  );
}

/** "20 detik, satu adegan" for a video that is one frame; else the span "4,0 s.d. 11,0 detik". */
const timeText = (f: Frame, only: boolean): string => (only ? `${Number.isInteger(f.endSec - f.startSec) ? f.endSec - f.startSec : sec(f.endSec - f.startSec)} detik, satu adegan` : `${sec(f.startSec)} s.d. ${sec(f.endSec)} detik`);

/** A frame's name and time, its subtitle and its motion notes. */
function Notes({ frame, only }: { frame: Frame; only: boolean }) {
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <p className="type-label text-ink">
        Frame {frame.n} · {frame.name}
      </p>
      <p className="type-caption text-text-2">{timeText(frame, only)}</p>
      <p className="type-kicker text-text-2">Subtitle</p>
      <p>{frame.subtitle}</p>
      {frame.motion.length > 0 ? (
        <>
          <p className="type-kicker text-text-2">Gerak</p>
          <ul className="list-disc pl-5">
            {frame.motion.map((m) => (
              <li key={m}>{m}</li>
            ))}
          </ul>
        </>
      ) : null}
    </div>
  );
}

const WHITE = 'min-w-0 rounded-hm bg-paper p-4';

/** One frame and its notes in one white card; a 9:16 frame is three quarters of the card, to the left. */
export function FrameCard({ frame, zones, stpw, below }: { frame: Frame; zones?: boolean; stpw?: string | null; below?: React.ReactNode }) {
  return (
    <li className={`${WHITE} flex flex-col gap-3`}>
      <div className="w-3/4">
        <StoryFrame frame={frame} zones={zones} stpw={stpw} />
      </div>
      <Notes frame={frame} only={false} />
      {below}
    </li>
  );
}

/**
 * The whole storyboard: a block per aspect (9:16, 16:9, 1:1), each with its timing bar; 9:16 cards side by side, 16:9 as one card.
 * AI-18b: `below` adds a part under a frame's notes (the clip row of /video/<id>); without it the storyboard is as before.
 */
export function Storyboard({ frames, durationSec, zones = false, stpw = null, below }: { frames: readonly Frame[]; durationSec: number; zones?: boolean; stpw?: string | null; below?: (frame: Frame) => React.ReactNode }) {
  const aspects = [...new Set(frames.map((f) => f.aspect))];
  return (
    <div className="flex flex-col gap-6">
      {aspects.map((a) => {
        const own = frames.filter((f) => f.aspect === a);
        return (
          <section key={a} className="flex flex-col gap-3">
            <h2 className="type-h3">{ASPECT_TITLE[a]}</h2>
            <TimingBar frames={own} durationSec={durationSec} label={`Waktu frame ${ASPECT_NAME[a]}`} />
            {a === 'VERTICAL' ? (
              <ul className="grid grid-cols-1 gap-4 @min-[48rem]:grid-cols-3">
                {own.map((f) => (
                  <FrameCard key={f.n} frame={f} zones={zones} stpw={stpw} below={below?.(f)} />
                ))}
              </ul>
            ) : (
              <ul className={`${WHITE} flex flex-col gap-6`}>
                {own.map((f) => (
                  <li key={f.n} className="grid gap-4 @min-[48rem]:grid-cols-[3fr_2fr]">
                    <StoryFrame frame={f} zones={zones} stpw={stpw} />
                    {below ? (
                      <div className="flex min-w-0 flex-col gap-3">
                        <Notes frame={f} only={own.length === 1} />
                        {below(f)}
                      </div>
                    ) : (
                      <Notes frame={f} only={own.length === 1} />
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
        );
      })}
    </div>
  );
}
