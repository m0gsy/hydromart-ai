// Video frames drawn to the Fresh Flow kit's video spec (Gaya subtitle video, Frame penutup video).
// Every size is in em of one base set in container width units, so a thumbnail and a full
// 1080 x 1920 frame keep the same proportions. Static assets: the seven data states do not
// apply to them.

const BASE = {
  // The subtitle size: 60 px on 1080 x 1920, 48 px on 1920 x 1080.
  portrait: { aspect: 'aspect-[9/16]', font: '5.556cqw' },
  landscape: { aspect: 'aspect-video', font: '2.5cqw' },
} as const;

type Orientation = keyof typeof BASE;

// Under 1080 x 1920 the subtitle sits just above the app buttons (the bottom 420 px, 38.9% of
// the width, which is what a vertical margin in % is measured against) and left of the right
// column (140 px, 2.33 em).
const SUBTITLE_PORTRAIT = 'mb-[40%] pr-[2.6em] pl-[0.6em]';

/** The subtitle box: Source Sans 3 600, sentence case, white on ink, no radius, no shadow. */
export function Subtitle({ children }: { children: React.ReactNode }) {
  return <p className="mx-auto max-w-[16em] bg-ink px-[0.47em] py-[0.33em] text-center leading-tight font-semibold text-surface">{children}</p>;
}

function AiLabel() {
  return <p className="inline-block border border-ink bg-surface px-[0.4em] text-[0.45em] text-ink">Dibuat dengan AI</p>;
}

/** The logo goes here; this repository holds no logo file yet. */
function LogoSlot() {
  return (
    <p className="inline-flex border border-dashed border-ink px-[0.5em] py-[0.25em] text-[0.5em] font-semibold text-ink">
      [LOGO HYDROMART]
    </p>
  );
}

/** The brand waves: the one place besides the logo where the brand blue and green appear. */
function Waves() {
  return (
    <svg viewBox="0 0 120 16" preserveAspectRatio="none" aria-hidden="true" focusable="false" className="h-[1.6em] w-full">
      <path d="M0 6 C20 0 40 12 60 6 S100 0 120 6" fill="none" className="stroke-(--hm-brand-blue)" strokeWidth="1.2" vectorEffect="non-scaling-stroke" />
      <path d="M0 9 C20 3 40 15 60 9 S100 3 120 9" fill="none" className="stroke-data" strokeWidth="1.2" vectorEffect="non-scaling-stroke" />
      <path d="M0 12 C20 6 40 18 60 12 S100 6 120 12" fill="none" className="stroke-(--hm-brand-green)" strokeWidth="1.2" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

/** A dashed safe zone that stays empty of words, named in small type. */
function Zone({ label, className }: { label: string; className: string }) {
  return (
    <div aria-hidden="true" className={`absolute border border-dashed border-annot bg-paper ${className}`}>
      <span className="absolute right-[0.3em] bottom-[0.2em] text-[0.35em] text-label">{label}</span>
    </div>
  );
}

/**
 * One frame. `zones` draws the safe zones of the spec: under 1080 x 1920 the app buttons
 * (bottom 420 px) and the right column (140 px); under 1920 x 1080 the player's title and
 * controls.
 */
export function VideoFrame({
  orientation,
  label,
  zones = false,
  children,
}: {
  orientation: Orientation;
  /** What the frame shows, for screen readers: the frame is a picture. */
  label: string;
  zones?: boolean;
  children: React.ReactNode;
}) {
  const base = BASE[orientation];
  return (
    <div role="img" aria-label={label} className={`@container relative overflow-hidden border border-ink bg-surface ${base.aspect}`}>
      <div className="absolute inset-0" style={{ fontSize: base.font }}>
        {zones && orientation === 'portrait' ? (
          <>
            <Zone label="zona tombol aplikasi" className="inset-x-0 bottom-0 h-[21.875%]" />
            <Zone label="zona kanan" className="top-0 right-0 bottom-[21.875%] w-[12.963%] border-b-0" />
          </>
        ) : null}
        {zones && orientation === 'landscape' ? (
          <>
            <Zone label="zona judul pemutar" className="inset-x-0 top-0 h-[11%]" />
            <Zone label="zona kontrol pemutar" className="inset-x-0 bottom-0 h-[12%]" />
          </>
        ) : null}
        <div className="relative flex size-full flex-col">{children}</div>
      </div>
    </div>
  );
}

/** The closing frame: one call to action, the legal name and STPW, the AI label. */
export function ClosingFrame({ orientation, zones = false }: { orientation: Orientation; zones?: boolean }) {
  const portrait = orientation === 'portrait';
  return (
    <VideoFrame
      orientation={orientation}
      zones={zones}
      label="Frame penutup: Jadwalkan konsultasi di hydromart.id atau lanjut di WhatsApp, dengan label Dibuat dengan AI"
    >
      <div className={`flex flex-1 flex-col gap-[0.6em] px-[0.6em] ${portrait ? 'pt-[3em] pr-[2.6em]' : 'pt-[2.5em]'}`}>
        <div>
          <AiLabel />
        </div>
        <Waves />
        <div>
          <LogoSlot />
        </div>
        <div className={portrait ? 'mt-[2em]' : 'mt-[0.5em] flex items-end justify-between gap-[1em]'}>
          <div className="flex flex-col items-start gap-[0.3em]">
            <p className="bg-data px-[0.8em] py-[0.5em] text-[0.9em] font-semibold text-surface">Jadwalkan konsultasi</p>
            <p className="font-serif text-[1.2em] font-semibold text-ink">
              hydromart.id <span className="font-sans text-[0.45em] font-normal">atau lanjut di WhatsApp</span>
            </p>
          </div>
          <p className="text-[0.3em] text-text-2">[NAMA BADAN USAHA] · STPW [NOMOR STPW]</p>
        </div>
      </div>
      <div className={portrait ? SUBTITLE_PORTRAIT : 'mb-[7%] px-[0.6em]'}>
        <Subtitle>Jadwalkan konsultasi di hydromart.id</Subtitle>
      </div>
    </VideoFrame>
  );
}

/** The opening frame of the franchise draft. */
export function OpeningFrame() {
  return (
    <VideoFrame orientation="portrait" label="Frame 1: Depot air minum isi ulang HYDROMART, dengan label Dibuat dengan AI">
      <div className="flex flex-1 flex-col gap-[0.6em] px-[0.6em] pt-[3em]">
        <div>
          <AiLabel />
        </div>
        <LogoSlot />
        <Waves />
        <p className="mt-auto font-serif text-[1.25em] leading-tight font-semibold text-ink">Depot air minum isi ulang HYDROMART</p>
      </div>
      <div className={`mt-[0.5em] ${SUBTITLE_PORTRAIT}`}>
        <Subtitle>Ingin punya depot air minum isi ulang di lingkungan Anda?</Subtitle>
      </div>
    </VideoFrame>
  );
}

const STEPS = ['Konsultasi', 'Survei lokasi', 'Prospektus diserahkan', 'Perjanjian dan pembangunan', 'Pelatihan dan buka'];

/** The middle frame: the five steps and the 14 days to study the prospectus. */
export function StepsFrame() {
  return (
    <VideoFrame orientation="portrait" label="Frame 2: lima tahap waralaba dan 14 hari masa mempelajari prospektus">
      <div className="flex flex-1 flex-col gap-[0.4em] px-[0.6em] pt-[3em]">
        <div>
          <AiLabel />
        </div>
        <ol className="flex flex-col text-[0.45em] text-ink">
          {STEPS.map((step, i) => (
            <li key={step} className="border-b border-rule py-[0.2em]">
              <span className="font-semibold text-data">{i + 1}</span> {step}
            </li>
          ))}
        </ol>
        <p className="font-serif text-[1.5em] leading-none font-semibold text-data">14 hari</p>
        <p className="text-[0.4em] text-ink">masa mempelajari prospektus</p>
        <p className="text-[0.4em] font-semibold text-ink">Biaya paket: [ANGKA PROSPEKTUS]</p>
      </div>
      <div className={SUBTITLE_PORTRAIT}>
        <Subtitle>Lima tahap. Prospektus Anda terima paling lambat 14 hari sebelum perjanjian.</Subtitle>
      </div>
    </VideoFrame>
  );
}
