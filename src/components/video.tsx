// Video frames drawn to the Desain Akrab kit's video spec (Gaya subtitle video, Frame penutup video).
// Every size is in em of one base set in container width units, so a thumbnail and a full
// 1080 x 1920 frame keep the same proportions. Static assets: the seven data states do not
// apply to them.
// AI-18d: the render page draws a frame at `t` ms of its motion (plan section 2.2), full size and, over a depot clip,
// `transparent`. Without `t` nothing moves and every frame is drawn as before.

import { useId } from 'react';

import { subtitleParts } from '@/lib/video/timeline';

/** When every motion of a frame has ended, in ms: an animated frame is shot from 0 to here, then held. */
export const MOTION_END = 800;

/** How far a motion running from `from` to `to` ms has come at `t` ms, eased out (cubic): 0 to 1. No `t` is the end. */
export function progress(t: number | undefined, from: number, to: number): number {
  if (t === undefined) return 1;
  const x = Math.min(1, Math.max(0, (t - from) / (to - from)));
  return 1 - (1 - x) ** 3;
}

/** Rising into place and fading in: from 12 % of its own height lower and unseen. At the end no style at all, as before. */
export const rise = (p: number): React.CSSProperties | undefined => (p >= 1 ? undefined : { opacity: p, transform: `translateY(${((1 - p) * 12).toFixed(3)}%)` });

/**
 * When step `i` of `n` comes in, in ms: 0.4 s each, 0.12 s apart; more than 4 come closer together so the last one is in by
 * MOTION_END (owner, 7 Dec: a frame may hold 8 steps and the motion is shot for 0.8 s only).
 */
export function stepSpan(i: number, n: number): [number, number] {
  const gap = Math.min(120, (MOTION_END - 400) / Math.max(1, n - 1));
  return [i * gap, i * gap + 400];
}

const BASE = {
  // The subtitle size: 60 px on 1080 x 1920, 48 px on 1920 x 1080.
  portrait: { aspect: 'aspect-[9/16]', font: '5.556cqw' },
  landscape: { aspect: 'aspect-video', font: '2.5cqw' },
  // AI-AK7b: a 1:1 cut (1080 x 1080), no zones of its own.
  square: { aspect: 'aspect-square', font: '4.2cqw' },
} as const;

type Orientation = keyof typeof BASE;

/**
 * Over a depot clip every word but the subtitle sits on its own paper box: ink straight on a recording cannot be read
 * (owner, 25 Dec 2026). The box's padding is taken back by its margin, so lines break and stand exactly as without it.
 */
export const OVER_CLIP = '-mx-[0.3em] -my-[0.06em] w-fit rounded-[0.25em] bg-paper px-[0.3em] py-[0.06em]';

// Under 1080 x 1920 the subtitle sits just above the app buttons (the bottom 420 px, 38.9% of
// the width, which is what a vertical margin in % is measured against) and inside the sides' 6%.
const SUBTITLE_PORTRAIT = 'mb-[40%] px-[1.1em]';

/**
 * The subtitle box: Plus Jakarta Sans 800, sentence case, white on ink at 86 %, radius 24 px,
 * at most two lines of about 32 characters, centred. Tahap 1: with `lit` (the render page) every word is its own span and
 * word `lit` (timeline.ts subtitleParts; -1 none) sits on the data blue, the word being spoken. The sentence stays whole and
 * nothing types in; the lit word's padding is taken back by its margin, so the lines break exactly as without it.
 */
export function Subtitle({ children, lit }: { children: React.ReactNode; lit?: number }) {
  let w = -1;
  return (
    <p className="mx-auto max-w-[18em] rounded-[0.4em] bg-ink/86 px-[0.47em] py-[0.33em] text-center leading-tight font-extrabold text-paper">
      {lit === undefined || typeof children !== 'string'
        ? children
        : subtitleParts(children).map((part, i) => {
            if (!part.word) return part.text;
            w += 1;
            return (
              <span key={i} data-word={w} className={w === lit ? '-mx-[0.12em] rounded-[0.2em] bg-data px-[0.12em]' : undefined}>
                {part.text}
              </span>
            );
          })}
    </p>
  );
}

// The caller gives the whole size (height and width): a `w-auto` added here would fight a `w-[50cqw]` in the generated CSS and, where it won, left the logo at its natural 234 px, wider than a small thumbnail.
function Logo({ className = 'h-[1.1em] w-auto' }: { className?: string }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element -- a fixed local PNG pair, nothing for the image optimizer to do
    <img src="/brand/hydromart-horizontal.png" srcSet="/brand/hydromart-horizontal.png 1x, /brand/hydromart-horizontal@2x.png 2x" width={234} height={40} alt="HYDROMART" className={`${className} max-w-none shrink-0 self-center`} />
  );
}

/** The brand waves, blue over green, along the bottom of every frame. With `t` they slide in from the left (opening frame). */
function Waves({ t }: { t?: number }) {
  const p = progress(t, 0, MOTION_END);
  return (
    <svg
      viewBox="0 0 120 16"
      preserveAspectRatio="none"
      aria-hidden="true"
      focusable="false"
      className="absolute inset-x-0 bottom-0 h-[1.6em] w-full"
      style={p >= 1 ? undefined : { opacity: p, transform: `translateX(${(-30 * (1 - p)).toFixed(3)}%)` }}
    >
      <path d="M0 6 C20 0 40 12 60 6 S100 0 120 6" fill="none" className="stroke-(--hm-brand-blue)" strokeWidth="1.6" vectorEffect="non-scaling-stroke" />
      <path d="M0 11 C20 5 40 17 60 11 S100 5 120 11" fill="none" className="stroke-(--hm-brand-green)" strokeWidth="1.6" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

/** The app buttons' zone as an attention hatch: no words go here. */
function Hatch({ label, className }: { label: string; className: string }) {
  const id = useId().replace(/[^a-zA-Z0-9]/g, '');
  return (
    <div aria-hidden="true" className={`absolute ${className}`}>
      <svg className="absolute inset-0 size-full opacity-40" focusable="false">
        <defs>
          <pattern id={id} width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <path d="M0 0V8" className="stroke-attention-fill" strokeWidth="1.5" />
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill={`url(#${id})`} />
      </svg>
      <span className="absolute right-[0.3em] bottom-[0.2em] whitespace-nowrap text-[length:max(10px,0.35em)] text-attention-text">{label}</span>
    </div>
  );
}

/**
 * One frame. `zones` draws the spec's zones in the kit: the safe zone (6 % of the sides, 18 % of
 * the bottom) as a dashed accent line, and the app buttons' zone as a hatch.
 * AI-18d: with `t` the frame is a picture of the video (the render page): as wide as its box, no border or corners, the waves
 * at `t` ms of their slide; `transparent` leaves out the paper so the clip behind shows (its words then sit on OVER_CLIP).
 */
export function VideoFrame({
  orientation,
  label,
  zones = false,
  t,
  transparent = false,
  children,
}: {
  orientation: Orientation;
  /** What the frame shows, for screen readers: the frame is a picture. */
  label: string;
  zones?: boolean;
  t?: number;
  transparent?: boolean;
  children: React.ReactNode;
}) {
  const base = BASE[orientation];
  const box = t === undefined ? `@container relative max-w-full overflow-hidden rounded-hm border border-rule bg-paper ${base.aspect}` : `@container relative w-full overflow-hidden ${transparent ? '' : 'bg-paper '}${base.aspect}`;
  return (
    <div role="img" aria-label={label} className={box}>
      <div className="absolute inset-0" style={{ fontSize: base.font }}>
        {zones && orientation === 'portrait' ? (
          <>
            <div aria-hidden="true" className="absolute inset-x-[6%] top-[6%] bottom-[18%] border border-dashed border-accent" />
            <Hatch label="zona tombol aplikasi" className="inset-x-0 bottom-0 h-[21.875%]" />
            <Hatch label="zona kanan" className="top-0 right-0 bottom-[21.875%] w-[12.963%]" />
          </>
        ) : null}
        {zones && orientation === 'landscape' ? (
          <>
            <div aria-hidden="true" className="absolute inset-x-[6%] top-[11%] bottom-[18%] border border-dashed border-accent" />
            <Hatch label="zona judul pemutar" className="inset-x-0 top-0 h-[11%]" />
            <Hatch label="zona kontrol pemutar" className="inset-x-0 bottom-0 h-[12%]" />
          </>
        ) : null}
        <Waves t={t} />
        <div className="relative flex size-full flex-col pb-[1.2em]">{children}</div>
      </div>
    </div>
  );
}

/**
 * The closing frame: the logo, depothydromart.id, one button, "atau Lanjut di WhatsApp", and the legal
 * line with the STPW number from the first frame on: the approved claim's text as it is, which starts with "STPW "
 * (the claims CHECK). Without a number the line says so, and the frame does not pass. AI-18d: with `t` the button
 * rises into place from 0.2 to 0.8 s; the rest stands from the start. Over a clip (`transparent`) all of it sits on one paper
 * card, so the logo, the button and the legal line keep their colours and can be read.
 */
export function ClosingFrame({ orientation, zones = false, stpw, subtitle = 'Jadwalkan konsultasi di depothydromart.id', t, transparent, lit }: { orientation: Orientation; zones?: boolean; stpw?: string; subtitle?: string; t?: number; transparent?: boolean; lit?: number }) {
  const portrait = orientation === 'portrait';
  const words = (
    <>
      <Logo className={portrait ? 'h-auto w-[50cqw]' : 'h-[1.1em] w-auto'} />
      <p className={`font-extrabold text-ink ${portrait ? 'text-[8cqw]' : 'text-[1.15em]'}`}>depothydromart.id</p>
      <p className={`rounded-control bg-data px-[0.8em] py-[0.45em] font-bold text-paper ${portrait ? 'text-[5.5cqw]' : 'text-[0.7em]'}`} style={rise(progress(t, 200, MOTION_END))}>
        Jadwalkan konsultasi
      </p>
      <p className={`font-semibold text-ink ${portrait ? 'text-[4.5cqw]' : 'text-[0.4em]'}`}>atau Lanjut di WhatsApp</p>
      <p className={`font-semibold text-text-2 ${portrait ? 'text-[length:max(10px,3.8cqw)]' : 'text-[0.3em]'}`}>
        PT Indowater Air Minum.{' '}
        {stpw ? (
          stpw
        ) : (
          <>
            STPW: <span className="font-bold text-attention-text">[NOMOR STPW BELUM DIISI]</span>
          </>
        )}
      </p>
    </>
  );
  return (
    <VideoFrame
      orientation={orientation}
      zones={zones}
      t={t === undefined ? undefined : MOTION_END}
      transparent={transparent}
      label="Frame penutup: Jadwalkan konsultasi di depothydromart.id atau Lanjut di WhatsApp"
    >
      <div className={`flex flex-1 flex-col items-center justify-center gap-[0.5em] text-center ${portrait ? 'px-[1.1em] pt-[3em]' : 'px-[2em] pt-[2em]'}`}>
        {transparent ? <div className="flex flex-col items-center gap-[0.5em] rounded-[0.4em] bg-paper px-[0.6em] py-[0.6em]">{words}</div> : words}
      </div>
      <div className={portrait ? SUBTITLE_PORTRAIT : 'mb-[3%] px-[2em]'}>
        <Subtitle lit={lit}>{subtitle}</Subtitle>
      </div>
    </VideoFrame>
  );
}

/** The opening frame of the franchise draft. */
export function OpeningFrame() {
  return (
    <VideoFrame orientation="portrait" label="Frame 1: Depot air minum isi ulang HYDROMART">
      <div className="flex flex-1 flex-col gap-[0.6em] px-[1.1em] pt-[3em]">
        <Logo />
        <p className="mt-auto text-[1.25em] leading-tight font-extrabold text-ink">Depot air minum isi ulang HYDROMART</p>
      </div>
      <div className={`mt-[0.5em] ${SUBTITLE_PORTRAIT}`}>
        <Subtitle>Ingin punya depot air minum isi ulang di lingkungan Anda?</Subtitle>
      </div>
    </VideoFrame>
  );
}

const STEPS = ['Konsultasi', 'Survei lokasi', 'Prospektus diserahkan', 'Perjanjian dan pembangunan', 'Pelatihan dan buka'];

/** The numbered steps; with `t` they come in one after another (stepSpan), over a clip each on its own paper box. */
export function Steps({ className, items = STEPS, t, overClip = false }: { className: string; items?: readonly string[]; t?: number; overClip?: boolean }) {
  return (
    <ol className={`flex flex-col gap-[0.25em] font-bold text-ink ${className}`}>
      {items.map((step, i) => (
        <li key={step} className={`flex items-start gap-[0.5em]${overClip ? ` ${OVER_CLIP}` : ''}`} style={rise(progress(t, ...stepSpan(i, items.length)))}>
          <span aria-hidden="true" className="grid size-[1.7em] shrink-0 place-items-center rounded-full bg-data text-[0.85em] text-paper">
            {i + 1}
          </span>
          {step}
        </li>
      ))}
    </ol>
  );
}

/** The middle frame: the five steps and the 14 days to study the prospectus. */
export function StepsFrame() {
  return (
    <VideoFrame orientation="portrait" label="Frame 2: lima tahap waralaba dan 14 hari masa mempelajari prospektus">
      <div className="flex flex-1 flex-col justify-end gap-[0.4em] px-[1.1em] pt-[3em]">
        <Steps className="text-[0.5em]" />
        <p className="text-[0.4em] font-semibold text-ink">Biaya paket: [ANGKA PROSPEKTUS]</p>
      </div>
      <div className={SUBTITLE_PORTRAIT}>
        <Subtitle>Lima tahap. Prospektus Anda terima paling lambat 14 hari sebelum perjanjian.</Subtitle>
      </div>
    </VideoFrame>
  );
}

/** The 16:9 frame (1920 x 1080): the headline on the left, the five steps on the right. */
export function WideFrame() {
  return (
    <VideoFrame orientation="landscape" label="Frame 16:9: Dari konsultasi sampai depot buka, lima tahap">
      <div className="grid flex-1 grid-cols-2 items-start gap-[1em] px-[1.5em] pt-[2.4em]">
        <p className="text-[1.5em] leading-tight font-extrabold text-ink">Dari konsultasi sampai depot buka</p>
        <Steps className="text-[0.6em]" />
      </div>
      <div className="mb-[2%] px-[1.5em]">
        <Subtitle>Lima tahap dari konsultasi sampai depot buka. Jadwalkan konsultasi di depothydromart.id</Subtitle>
      </div>
    </VideoFrame>
  );
}
