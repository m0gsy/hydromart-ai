// The Desain Akrab kit's AI components. Whatever the AI produces is labelled as a suggestion; the
// decision stays with a person, and an AI answer cites its sources and does no arithmetic of
// its own.
import { Chip, DataState, NORMAL, type ChipKind, type DataStatus } from './data-state';
import { CheckCircleIcon, CheckIcon, ProhibitIcon, StarIcon } from './icons';
import { Button } from './ui';

/** A citation mark in an AI answer, pointing at the numbered source under it. */
export function Ref({ n }: { n: number }) {
  return <sup className="type-label text-data">[{n}]</sup>;
}

/** Kartu jawaban AI dengan sumber: the header, the question, the answer with [n] marks, the sources. */
export function AiAnswer({
  question,
  status = NORMAL,
  sources = [],
  footer,
  children,
}: {
  question?: string;
  status?: DataStatus;
  sources?: string[];
  footer?: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-3 rounded-hm bg-paper p-4">
      <p className="type-kicker flex items-start gap-2 text-text-2">
        <StarIcon className="mt-0.5 size-4 text-accent" />
        <span>Tanya AI. Menjawab dari data ops, tidak menghitung sendiri.</span>
      </p>
      {question ? <p className="type-h3">{question}</p> : null}
      <DataState status={status}>
        <div>{children}</div>
        {sources.length > 0 ? (
          <div className="flex flex-col gap-1 border-t border-rule pt-3">
            <p className="type-label text-ink">Sumber</p>
            <ol className="type-caption flex flex-col gap-1 text-label">
              {sources.map((s, i) => (
                <li key={s}>
                  [{i + 1}] {s}
                </li>
              ))}
            </ol>
          </div>
        ) : null}
        {footer ? <p className="type-caption text-label">{footer}</p> : null}
      </DataState>
    </div>
  );
}

export type SuggestionOutcome =
  | { kind: 'accepted'; by: string; at: string }
  | { kind: 'dismissed'; by: string; at: string; reason: string };

/**
 * Kartu saran AI in its first three states: Baru (Terima and Abaikan), Diterima, Diabaikan.
 * The fourth, "Data belum cukup", is `AiSuggestionInsufficient`.
 */
export function AiSuggestion({
  title,
  basis,
  outcome,
  status = NORMAL,
}: {
  title: string;
  basis: string;
  outcome?: SuggestionOutcome;
  status?: DataStatus;
}) {
  return (
    <DataState status={status}>
      <div className="flex min-w-0 flex-col gap-2 rounded-hm bg-info-bg p-4">
        <Chip kind="note">Saran AI, bukan keputusan</Chip>
        <p className="font-bold">{title}</p>
        <p className="type-caption text-text-2">{basis}</p>
        {outcome?.kind === 'accepted' ? (
          <p className="type-label flex items-center gap-2 text-accent">
            <CheckCircleIcon />
            <span>
              Diterima {outcome.by} {outcome.at}, jadi tugas
            </span>
          </p>
        ) : outcome?.kind === 'dismissed' ? (
          <p className="type-label flex items-center gap-2 rounded-control bg-range px-3 py-2 text-ink">
            <ProhibitIcon />
            <span>
              Diabaikan {outcome.by} {outcome.at}: {outcome.reason}
            </span>
          </p>
        ) : (
          // Recording the choice belongs to the PR that owns the lead; these are its controls.
          <div className="mt-1 grid grid-cols-2 gap-3">
            <Button size="small">
              Terima <CheckIcon />
            </Button>
            <Button size="small" variant="secondary">
              Abaikan
            </Button>
          </div>
        )}
      </div>
    </DataState>
  );
}

/** The suggestion that is not made: a white card, an attention chip, why, and where the data came from. */
export function AiSuggestionInsufficient({ title, source, children }: { title: string; source: string; children: React.ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-2 rounded-hm border border-rule bg-paper p-4">
      <p className="type-h3">{title}</p>
      <Chip kind="partial">Data belum cukup</Chip>
      <p>{children}</p>
      <p className="type-caption text-label">{source}</p>
    </div>
  );
}

const SCORES: Record<'panas' | 'hangat' | 'dingin', { kind: ChipKind; text: string }> = {
  panas: { kind: 'complete', text: 'Panas' },
  hangat: { kind: 'stale', text: 'Hangat' },
  dingin: { kind: 'cool', text: 'Dingin' },
};

/** Kartu skor lead dengan alasan: "Skor AI: Panas, Hangat or Dingin", or "Skor ditunda", and the reasons. */
export function LeadCard({
  name,
  meta,
  score,
  reasons,
  footer,
}: {
  name: string;
  meta: React.ReactNode;
  score: keyof typeof SCORES | 'ditunda';
  reasons: string[];
  footer?: React.ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-2 rounded-hm border border-rule bg-paper p-3">
      <div>
        <h3 className="font-bold">{name}</h3>
        <p className="type-caption text-text-2">{meta}</p>
      </div>
      <div>
        {score === 'ditunda' ? (
          <Chip kind="empty">Skor ditunda</Chip>
        ) : (
          <Chip kind={SCORES[score].kind}>Skor AI: {SCORES[score].text}</Chip>
        )}
      </div>
      <p className="type-label text-ink">Alasan skor</p>
      <ul className="type-caption list-disc pl-4 text-ink">
        {reasons.map((r) => (
          <li key={r}>{r}</li>
        ))}
      </ul>
      {footer ? <p className="type-caption text-label">{footer}</p> : null}
    </div>
  );
}

export type Region = {
  name: string;
  area: string;
  /** Estimated demand; with none the region is not ranked. */
  estimate?: { value: number; label: string };
  /** "Depot terdekat 7,8 km. Lead aktif: 1". */
  detail: string;
  /** Why there is no estimate. */
  note?: string;
};

/** Daftar wilayah peluang: ranked by estimated demand, with distance and active leads. */
export function RegionList({ items, footnote }: { items: Region[]; footnote?: string }) {
  const top = Math.max(...items.map((r) => r.estimate?.value ?? 0), 1);
  let rank = 0;
  return (
    <div className="min-w-0">
      <ol className="flex flex-col divide-y divide-rule">
        {items.map((r) => (
          <li key={r.name} className="flex flex-col gap-1 py-3 first:pt-0">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
              <p className="min-w-0">
                <strong>
                  {r.estimate ? `${(rank += 1)}. ` : ''}
                  {r.name}
                </strong>
                , {r.area}
              </p>
              {r.estimate ? <strong className="shrink-0">{r.estimate.label}</strong> : <Chip kind="partial">Data belum cukup</Chip>}
            </div>
            {r.estimate ? (
              <span aria-hidden="true" className="block h-2 w-full overflow-hidden rounded-pill bg-range">
                <span className="block h-full rounded-pill bg-data" style={{ width: `${(r.estimate.value / top) * 100}%` }} />
              </span>
            ) : null}
            {r.note ? <p className="type-caption text-text-2">{r.note}</p> : null}
            <p className="type-caption text-text-2">{r.detail}</p>
          </li>
        ))}
      </ol>
      {footnote ? <p className="type-caption mt-2 text-label">{footnote}</p> : null}
    </div>
  );
}
