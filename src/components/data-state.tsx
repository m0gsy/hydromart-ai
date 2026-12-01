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
import { ClockIcon, CheckIcon, EyeOffIcon, LockIcon, PauseIcon } from './icons';
import { Button, Link } from './ui';

export type DataStatus =
  | { state: 'normal' }
  | { state: 'loading'; label: string; sources?: string }
  | { state: 'empty'; title?: string; reason: React.ReactNode }
  | { state: 'stale'; label: string; action?: string; /** Where "Muat ulang" goes: the page itself. */ href?: string }
  | { state: 'partial'; label: string }
  /** `partial`: only some fields are closed; the component shows the rest with those masked. */
  | { state: 'hidden'; title?: string; reason?: React.ReactNode; partial?: boolean }
  | { state: 'denied'; role: string; title?: string; reason: React.ReactNode; /** Where "Minta akses" goes; without it the kit shows a button only. */ requestHref?: string | null };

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

/** A status chip: icon and text, never colour alone. */
const CHIPS = {
  complete: { icon: CheckIcon, look: 'border-data text-data' },
  hold: { icon: PauseIcon, look: 'border-ink bg-ink text-surface' },
  note: { icon: null, look: 'border-data text-data' },
  loading: { icon: ClockIcon, look: 'border-rule text-ink' },
  empty: { icon: null, look: 'border-rule bg-paper text-ink' },
  stale: { icon: ClockIcon, look: 'border-ink bg-range text-ink' },
  attention: { icon: ClockIcon, look: 'border-attention-fill bg-attention-bg text-attention-text' },
  hidden: { icon: EyeOffIcon, look: 'border-rule text-ink' },
  denied: { icon: LockIcon, look: 'border-dashed border-ink text-ink' },
  plain: { icon: null, look: 'border-ink text-ink' },
} as const;

export type ChipKind = keyof typeof CHIPS;

export function Chip({ kind, children }: { kind: ChipKind; children: React.ReactNode }) {
  const { icon: Icon, look } = CHIPS[kind];
  return (
    <span className={`type-label inline-flex min-h-6 w-fit items-center gap-1.5 rounded-hm border px-2 py-0.5 ${look}`}>
      {Icon ? <Icon /> : null}
      {children}
    </span>
  );
}

/** A static frame where the data will be: never animated, never mistaken for a value. */
export function Skeleton() {
  return (
    <div aria-hidden="true" className="flex flex-col gap-2">
      {['w-11/12', 'w-2/3', 'w-4/5', 'w-1/2'].map((width) => (
        <div key={width} className={`h-3 bg-range ${width}`} />
      ))}
    </div>
  );
}

export function Loading({ label, sources }: { label: string; sources?: string }) {
  return (
    <div className="flex flex-col gap-3">
      <Chip kind="loading">{label}</Chip>
      <Skeleton />
      {sources ? <p className="type-caption mt-6 text-label">{sources}</p> : null}
    </div>
  );
}

/** A plain bordered note. The others below are its variants for one state each. */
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
    <div className={`rounded-hm border p-4 ${look}`}>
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
    <Note title={title} look="border-dashed border-rule">
      {children}
    </Note>
  );
}

export function HiddenNote({ title = 'Disembunyikan demi privasi', children }: { title?: string; children?: React.ReactNode }) {
  return (
    <Note title={title} icon={<EyeOffIcon />} look="border-rule bg-paper">
      {children}
    </Note>
  );
}

export function DeniedNote({ title, children, requestHref }: { title: string; children: React.ReactNode; requestHref?: string | null }) {
  return (
    <Note title={title} icon={<LockIcon />} look="border-dashed border-ink">
      {children}
      {/* `null`: a denial a request cannot lift (hydromart's own approval rights), so no button. */}
      {requestHref === null ? null : (
      <div className="mt-4">
        {requestHref ? (
          <Link variant="action" arrow href={requestHref}>
            Minta akses
          </Link>
        ) : (
          <Button variant="secondary">Minta akses</Button>
        )}
      </div>
      )}
    </Note>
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
          {/* Fetching again is the page's job (a refresh); the kit shows where it sits. */}
          <div>
            {status.href ? (
              <Link href={status.href}>{status.action ?? 'Muat ulang'}</Link>
            ) : (
              <Button variant="link">{status.action ?? 'Muat ulang'}</Button>
            )}
          </div>
        </div>
      );
    case 'partial':
      return (
        <div className="flex flex-col gap-3">
          <Chip kind="attention">{status.label}</Chip>
          {children}
        </div>
      );
    case 'hidden':
      if (!status.partial) return <HiddenNote title={status.title}>{status.reason}</HiddenNote>;
      return (
        <div className="flex flex-col gap-3">
          <Chip kind="hidden">{status.title ?? 'Disembunyikan'}</Chip>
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
