// AI-AK7b: the storyboard of a video (Desain Akrab PDF page 18): its frames as cards in the video's aspect, the timing bar
// and the motion notes. Static pictures of data; no video file is made or linked. Server-safe: no hooks of its own.
import type { Frame } from '@/lib/video/frames';

import { ClosingFrame, Steps, Subtitle, VideoFrame } from './video';

const ORIENTATION = { VERTICAL: 'portrait', WIDE: 'landscape', SQUARE: 'square' } as const;
/** Just above the app buttons (the bottom 420 px of 1080 x 1920); a 16:9 or 1:1 cut keeps a small margin. */
const SUBTITLE_AT = { VERTICAL: 'mb-[40%] px-[1.1em]', WIDE: 'mb-[3%] px-[2em]', SQUARE: 'mb-[3%] px-[1.1em]' } as const;
export const ASPECT_NAME: Record<Frame['aspect'], string> = { VERTICAL: '9:16', WIDE: '16:9', SQUARE: '1:1' };

/** 4 -> "4,0" (the PDF writes seconds with a decimal comma). */
export const sec = (n: number): string => n.toFixed(1).replace('.', ',');

export const ASPECT_TITLE: Record<Frame['aspect'], string> = { VERTICAL: 'Frame 9:16 untuk Reels dan TikTok', WIDE: 'Frame 16:9 untuk YouTube', SQUARE: 'Frame 1:1' };

/**
 * One frame drawn as PDF page 18 shows it: the on-screen part inside the safe zone (the headline, the numbered steps, the
 * line under them), the subtitle where the spec puts it; the closing frame is the kit's own. `stpw` is the registry's STPW
 * text, or null while it is missing (the closing frame then says so in the warning colour).
 */
export function StoryFrame({ frame, zones = false, stpw = null }: { frame: Frame; zones?: boolean; stpw?: string | null }) {
  const orientation = ORIENTATION[frame.aspect];
  if (frame.closing) return <ClosingFrame orientation={orientation} zones={zones} stpw={stpw ?? undefined} subtitle={frame.subtitle} />;
  const s = frame.screen;
  const wide = frame.aspect === 'WIDE';
  return (
    <VideoFrame orientation={orientation} zones={zones} label={`Frame ${frame.n}, ${frame.name}: ${[...(s ? [s.headline, ...(s.steps ?? []), s.note] : []), frame.subtitle].filter(Boolean).join(', ')}, dengan label Dibuat dengan AI`}>
      <div className={wide ? 'grid flex-1 grid-cols-2 items-start gap-[1em] px-[1.5em] pt-[2.4em]' : 'flex flex-1 flex-col justify-end gap-[0.4em] px-[1.1em] pt-[3em]'}>
        {s?.headline ? <p className={`font-extrabold leading-tight text-ink ${wide ? 'text-[1.5em]' : 'text-[1.25em]'}`}>{s.headline}</p> : null}
        {s?.steps ? <Steps className={wide ? 'text-[0.6em]' : 'text-[0.5em]'} items={s.steps} /> : null}
        {s?.note ? <p className="text-[0.4em] font-semibold text-ink">{s.note}</p> : null}
      </div>
      <div className={`${wide ? 'mb-[2%] px-[1.5em]' : SUBTITLE_AT[frame.aspect]} ${wide ? '' : 'mt-[0.5em]'}`}>
        <Subtitle>{frame.subtitle}</Subtitle>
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

/** One frame's card: the picture, its name and time, the subtitle and the motion notes. */
export function FrameCard({ frame, zones, stpw }: { frame: Frame; zones?: boolean; stpw?: string | null }) {
  return (
    <li className="flex w-full min-w-0 max-w-[22rem] flex-col gap-2 @min-[30rem]:max-w-none">
      <StoryFrame frame={frame} zones={zones} stpw={stpw} />
      <p className="type-label text-ink">
        Frame {frame.n} · {frame.name}
      </p>
      <p className="type-caption text-text-2">
        {sec(frame.startSec)} s.d. {sec(frame.endSec)} detik
      </p>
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
    </li>
  );
}

/** The whole storyboard: a block per aspect (9:16, 16:9, 1:1), each with its timing bar and its cards. */
export function Storyboard({ frames, durationSec, zones = false, stpw = null }: { frames: readonly Frame[]; durationSec: number; zones?: boolean; stpw?: string | null }) {
  const aspects = [...new Set(frames.map((f) => f.aspect))];
  return (
    <div className="flex flex-col gap-6">
      {aspects.map((a) => {
        const own = frames.filter((f) => f.aspect === a);
        return (
          <section key={a} className="flex flex-col gap-3">
            <h2 className="type-h3">{ASPECT_TITLE[a]}</h2>
            <TimingBar frames={own} durationSec={durationSec} label={`Waktu frame ${ASPECT_NAME[a]}`} />
            <ul className={`grid gap-4 ${a === 'WIDE' ? 'grid-cols-1 @min-[48rem]:grid-cols-2' : 'grid-cols-1 @min-[30rem]:grid-cols-2 @min-[48rem]:grid-cols-3'}`}>
              {own.map((f) => (
                <FrameCard key={f.n} frame={f} zones={zones} stpw={stpw} />
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
