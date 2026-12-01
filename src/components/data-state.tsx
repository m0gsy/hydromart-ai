// The seven states every data component of the Desain Akrab kit has (Kit desain, "Komponen data
// dalam tujuh keadaan"):
//
// - Normal.
// - Memuat (loading): a static skeleton, no animation.
// - Kosong (empty): no data yet, written with its reason and never as 0.
// - Basi (stale): data older than 15 minutes; the numbers stay, with their time.
// - Belum lengkap (partial): the day has not closed, or a source has a gap.
// - Disembunyikan (hidden): the data exists but is closed to this role for privacy.
// - Ditolak (denied): this role has no access; there is a button to ask for it.
import {
  ArrowClockwiseIcon,
  CheckCircleIcon,
  CircleHalfIcon,
  ClockIcon,
  EyeOffIcon,
  InfoIcon,
  LockIcon,
  PauseCircleIcon,
  PlayCircleIcon,
  PowerIcon,
  ProhibitIcon,
  WarningIcon,
  XIcon,
} from './icons';
import { Reload } from './reload';
import { Link } from './ui';

export type DataStatus =
  | { state: 'normal' }
  | { state: 'loading'; label: string; sources?: string }
  | { state: 'empty'; title?: string; reason: React.ReactNode }
  | { state: 'stale'; label: string; action?: string; /** Kept for callers; "Muat ulang" now refreshes the page itself. */ href?: string }
  | { state: 'partial'; label: string }
  /** `partial`: only some fields are closed; the component shows the rest with those masked. */
  | { state: 'hidden'; title?: string; reason?: React.ReactNode; partial?: boolean }
  | { state: 'denied'; role: string; title?: string; reason: React.ReactNode; /** Where "Minta akses" goes (default /minta-akses); `null` = a denial a request cannot lift, no button. */ requestHref?: string | null };

export const NORMAL: DataStatus = { state: 'normal' };

export type StateId = DataStatus['state'];

/** The seven states in the kit's order, with the kit's names. */
export const STATES: readonly { id: StateId; name: string }[] = [
  { id: 'normal', name: 'Normal' },
  { id: 'loading', name: 'Memuat' },
  { id: 'empty', name: 'Kosong' },
  { id: 'stale', name: 'Basi' },
  { id: 'partial', name: 'Belum lengkap' },
  { id: 'hidden', name: 'Disembunyikan' },
  { id: 'denied', name: 'Ditolak' },
];

// A chip is a full pill, always icon + text, 14 px 600 (never colour alone). Attention chips are
// attention-text on attention-bg; info chips accent on info-bg; the rest are ink on white or range.
const INFO = 'border-transparent bg-info-bg text-accent';
const ATTENTION = 'border-transparent bg-attention-bg text-attention-text';
const NEUTRAL = 'border-ink bg-paper text-ink';
const DASHED = 'border-dashed border-ink bg-paper text-ink';

/** The 12 status chips of the kit, then the variants the pages already use. */
const CHIPS = {
  complete: { icon: CheckCircleIcon, look: INFO },
  partial: { icon: CircleHalfIcon, look: ATTENTION },
  stale: { icon: ClockIcon, look: ATTENTION },
  loading: { icon: ArrowClockwiseIcon, look: 'border-transparent bg-range text-ink' },
  empty: { icon: InfoIcon, look: DASHED },
  hidden: { icon: EyeOffIcon, look: NEUTRAL },
  denied: { icon: LockIcon, look: NEUTRAL },
  running: { icon: PlayCircleIcon, look: INFO },
  waiting: { icon: ClockIcon, look: ATTENTION },
  failed: { icon: WarningIcon, look: ATTENTION },
  hold: { icon: PauseCircleIcon, look: 'border-ink bg-ink text-paper' },
  off: { icon: PowerIcon, look: DASHED },
  attention: { icon: WarningIcon, look: ATTENTION },
  note: { icon: InfoIcon, look: INFO },
  plain: { icon: InfoIcon, look: NEUTRAL },
  rejected: { icon: XIcon, look: ATTENTION },
  ignored: { icon: ProhibitIcon, look: 'border-transparent bg-range text-ink' },
  cool: { icon: ClockIcon, look: 'border-transparent bg-range text-ink' },
} as const;

export type ChipKind = keyof typeof CHIPS;

export function Chip({ kind, children }: { kind: ChipKind; children: React.ReactNode }) {
  const { icon: Icon, look } = CHIPS[kind];
  return (
    <span className={`type-label inline-flex min-h-8 w-fit max-w-full items-center gap-1.5 rounded-pill border px-3 py-1 ${look}`}>
      <Icon />
      <span className="min-w-0">{children}</span>
    </span>
  );
}

/** The 12 status chips of kit page 4, in the PDF's order. */
export const STATUS_CHIPS: readonly [ChipKind, string][] = [
  ['complete', 'Lengkap'],
  ['partial', 'Belum lengkap'],
  ['stale', 'Data per 09.05 WIB, basi 25 menit'],
  ['loading', 'Sedang dimuat'],
  ['empty', 'Belum ada data, bukan nol'],
  ['hidden', 'Disembunyikan demi privasi'],
  ['denied', 'Akses ditolak'],
  ['running', 'Berjalan'],
  ['waiting', 'Menunggu persetujuan'],
  ['failed', 'Gagal'],
  ['hold', 'Dijeda oleh manusia'],
  ['off', 'Mati'],
];

/** The domain chips of the plan: what the CRM, the approvals and the AI team write. */
export const DOMAIN_CHIPS: readonly [ChipKind, string][] = [
  ['attention', 'Quality hold sejak 16 Nov'],
  ['waiting', 'Revisi diminta'],
  ['complete', 'Menang'],
  ['complete', 'Skor AI: Panas'],
  ['stale', 'Skor AI: Hangat'],
  ['cool', 'Skor AI: Dingin'],
  ['empty', 'Skor ditunda'],
  ['failed', 'Lewat SLA kontak pertama'],
  ['attention', 'Kemungkinan duplikat'],
  ['partial', 'Data belum cukup'],
  ['partial', 'Hari berjalan belum lengkap'],
  ['failed', 'Ada selisih belum dijelaskan'],
  ['complete', 'Diterima'],
  ['ignored', 'Diabaikan'],
  ['complete', 'Selesai'],
  ['rejected', 'Ditolak'],
  ['complete', 'Disetujui'],
  ['off', 'Belum dibangun'],
  ['plain', 'Dilihat sebagai'],
  ['note', 'Data contoh'],
];

/** A static frame in the shape of the final block, in the range colour: never animated, never a value. */
export function Skeleton() {
  return (
    <div aria-hidden="true" className="flex flex-col gap-3">
      <div className="h-8 w-1/3 rounded-control bg-range" />
      <div className="h-5 w-full rounded-control bg-range" />
      {['w-11/12', 'w-2/3', 'w-4/5'].map((width) => (
        <div key={width} className={`h-3 rounded-control bg-range ${width}`} />
      ))}
    </div>
  );
}

export function Loading({ label, sources }: { label: string; sources?: string }) {
  return (
    <div className="flex flex-col gap-3">
      <Chip kind="loading">Sedang dimuat</Chip>
      <p className="type-kicker text-text-2">{label}</p>
      <Skeleton />
      <p className="type-caption text-label">Kerangka mengikuti bentuk akhir. Angka lama tidak ditampilkan.</p>
      {sources ? <p className="type-caption text-label">{sources}</p> : null}
    </div>
  );
}

/** A bordered block with a chip and a body. The notes below are its variants, one per state. */
export function Note({
  title,
  icon,
  look = 'border-rule',
  children,
}: {
  title: React.ReactNode;
  icon?: React.ReactNode;
  look?: string;
  children?: React.ReactNode;
}) {
  return (
    <div className={`rounded-hm border bg-paper p-4 ${look}`}>
      <p className="flex items-center gap-2 font-semibold text-ink">
        {icon}
        {title}
      </p>
      {children ? <div className="mt-1 text-text-2">{children}</div> : null}
    </div>
  );
}

export function EmptyNote({ title = 'Belum ada data, bukan nol', children }: { title?: string; children?: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-2">
      <Chip kind="empty">{title}</Chip>
      {children ? <div className="text-text-2">{children}</div> : null}
    </div>
  );
}

export function HiddenNote({ title = 'Disembunyikan demi privasi', children }: { title?: string; children?: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-2">
      <Chip kind="hidden">{title}</Chip>
      {children ? <div className="text-text-2">{children}</div> : null}
    </div>
  );
}

export function DeniedNote({ title, children, requestHref }: { title: string; children: React.ReactNode; requestHref?: string | null }) {
  return (
    <div className="flex flex-col items-start gap-2">
      <Chip kind="denied">{title}</Chip>
      <div className="text-text-2">{children}</div>
      {/* `null`: a denial a request cannot lift (hydromart's own approval rights), so no button. */}
      {requestHref === null ? null : (
        <Link variant="secondary" href={requestHref ?? '/minta-akses'}>
          Minta akses
        </Link>
      )}
    </div>
  );
}

/** A value closed for this role: what it is stays readable, the value does not. */
export function Masked({ children = 'disembunyikan' }: { children?: string }) {
  return (
    <span className="inline-flex items-center gap-1 text-text-2">
      <EyeOffIcon />
      <span aria-hidden="true">{'••••'}</span>
      <span className="sr-only">{children}</span>
    </span>
  );
}

/**
 * The body of a data component in its state. Normal shows `children`; stale and partial show
 * them under their chip; loading, empty, hidden and denied replace them.
 */
export function DataState({ status, children }: { status: DataStatus; children?: React.ReactNode }) {
  switch (status.state) {
    case 'normal':
      return <>{children}</>;
    case 'loading':
      return <Loading label={status.label} sources={status.sources} />;
    case 'empty':
      return <EmptyNote title={status.title}>{status.reason}</EmptyNote>;
    case 'stale':
      return (
        <div className="flex flex-col gap-3">
          <Chip kind="stale">{status.label}</Chip>
          {children}
          <div>
            <Reload>{status.action ?? 'Muat ulang'}</Reload>
          </div>
        </div>
      );
    case 'partial':
      return (
        <div className="flex flex-col gap-3">
          <Chip kind="partial">{status.label}</Chip>
          {children}
        </div>
      );
    case 'hidden':
      if (!status.partial) return <HiddenNote title={status.title}>{status.reason}</HiddenNote>;
      return (
        <div className="flex flex-col gap-3">
          <Chip kind="hidden">{status.title ?? 'Disembunyikan demi privasi'}</Chip>
          {children}
          {status.reason ? <p className="type-caption text-label">{status.reason}</p> : null}
        </div>
      );
    case 'denied':
      return (
        <DeniedNote title={status.title ?? `Akses ditolak untuk peran ${status.role}`} requestHref={status.requestHref}>
          {status.reason}
        </DeniedNote>
      );
  }
}
