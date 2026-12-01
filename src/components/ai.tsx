// The Desain Akrab kit's AI components. Whatever the AI produces is labelled as a suggestion; the
// decision stays with a person, and an AI answer cites its sources and does no arithmetic of
// its own.
import { Chip, DataState, NORMAL, type DataStatus } from './data-state';
import { BarsIcon, CheckIcon } from './icons';
import { Button } from './ui';

/** A citation mark in an AI answer, pointing at the numbered source under it. */
export function Ref({ n }: { n: number }) {
  return <sup className="type-label text-data">[{n}]</sup>;
}

/** Kartu jawaban AI dengan sumber: the question, the answer with [n] marks, the sources. */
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
    <div className="flex flex-col gap-2">
      {question ? <p className="type-kicker text-ink">{`“${question}”`}</p> : null}
      <DataState status={status}>
        <div>{children}</div>
        {sources.length > 0 ? (
          <ol className="type-caption flex flex-col gap-1 text-label">
            {sources.map((s, i) => (
              <li key={s}>
                [{i + 1}] {s}
              </li>
            ))}
          </ol>
        ) : null}
        {footer ? <p className="type-caption text-label">{footer}</p> : null}
      </DataState>
    </div>
  );
}

export type SuggestionOutcome =
  | { kind: 'accepted'; by: string; at: string }
  | { kind: 'dismissed'; by: string; at: string; reason: string };

/** Kartu saran AI: dashed edge, "Saran AI, bukan keputusan", Terima and Abaikan at 48 px. */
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
      <div className="flex flex-col gap-2 rounded-hm border border-dashed border-ink p-4">
        <p className="type-kicker text-text-2">Saran AI, bukan keputusan</p>
        <p className="font-semibold">{title}</p>
        <p className="type-caption text-label">{basis}</p>
        {outcome?.kind === 'accepted' ? (
          <p className="flex items-start gap-2">
            <CheckIcon className="mt-1 size-3.5 text-data" />
            <span>
              <strong className="text-data">
                Diterima {outcome.by}, {outcome.at}
              </strong>{' '}
              · menjadi tindak lanjut
            </span>
          </p>
        ) : outcome?.kind === 'dismissed' ? (
          <p className="text-text-2">
            Diabaikan {outcome.by}, {outcome.at} · alasan: {outcome.reason}
          </p>
        ) : null}
        {/* Recording the choice belongs to the PR that owns the lead; these are its controls. */}
        {outcome ? (
          <div>
            <Button variant="link">Batalkan</Button>
          </div>
        ) : (
          <div className="mt-1 grid grid-cols-2 gap-3">
            <Button>Terima</Button>
            <Button variant="secondary">Abaikan</Button>
          </div>
        )}
      </div>
    </DataState>
  );
}

const SCORES = {
  panas: { filled: 3, text: 'Panas', look: 'bg-attention-bg text-attention-text' },
  hangat: { filled: 2, text: 'Hangat', look: 'bg-info-bg text-data' },
  dingin: { filled: 1, text: 'Dingin', look: 'bg-paper text-ink' },
} as const;

/** Kartu skor lead dengan alasan: Panas, Hangat or Dingin as 1 to 3 bars and words, 2 or 3 reasons. */
export function LeadCard({
  name,
  meta,
  score,
  reasons,
  footer = 'Saran AI pencari mitra · Sales yang memutuskan',
}: {
  name: string;
  meta: React.ReactNode;
  score: keyof typeof SCORES | 'ditunda';
  reasons: string[];
  footer?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-2 rounded-hm border border-rule p-3">
      <div>
        <h3 className="font-semibold">{name}</h3>
        <p className="type-caption text-text-2">{meta}</p>
      </div>
      <div>
        {score === 'ditunda' ? (
          <Chip kind="attention">Skor saran ditunda</Chip>
        ) : (
          <span className={`type-label inline-flex items-center gap-1.5 rounded-hm px-2 py-0.5 ${SCORES[score].look}`}>
            <BarsIcon filled={SCORES[score].filled} />
            Skor saran: {SCORES[score].text}
          </span>
        )}
      </div>
      <ul className="type-caption list-disc pl-4">
        {reasons.map((r) => (
          <li key={r}>{r}</li>
        ))}
      </ul>
      <p className="type-caption text-label">{footer}</p>
    </div>
  );
}

export type Region = {
  name: string;
  area: string;
  /** Estimated demand; with none the region is not ranked. */
  estimate?: { value: number; label: string };
  detail: string;
};

/** Daftar wilayah peluang: ranked by estimated demand, with distance and active leads. */
export function RegionList({ items }: { items: Region[] }) {
  const top = Math.max(...items.map((r) => r.estimate?.value ?? 0), 1);
  let rank = 0;
  return (
    <ol className="flex flex-col divide-y divide-rule">
      {items.map((r) => (
        <li key={r.name} className="flex flex-col gap-1 py-2">
          <p>
            <strong>
              {r.estimate ? `${(rank += 1)} ` : ''}
              {r.name}
            </strong>{' '}
            <span className="type-caption text-text-2">{r.area}</span>
          </p>
          {r.estimate ? (
            <p className="flex items-center gap-2">
              <span
                aria-hidden="true"
                className="h-3 bg-data"
                style={{ width: `calc((100% - 8rem) * ${r.estimate.value / top})` }}
              />
              <span className="type-label">{r.estimate.label}</span>
            </p>
          ) : (
            <Chip kind="attention">Data belum cukup</Chip>
          )}
          <p className="type-caption text-label">{r.detail}</p>
        </li>
      ))}
    </ol>
  );
}
