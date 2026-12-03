// AK-7a: what a post or an ad says about its versions (PDF pages 11 and 12): the "v2" chip, the note of a revision
// asked for, the rule that failed, and the links between v1 and v2. Pure: the pages and the kit hand it plain props.
import { Chip } from './data-state';
import { Link } from './ui';

export type VersionLink = { href: string; version: number };
export type RevisionProps = {
  version: number;
  /** The note and the rule text of THIS row, when a revision was asked for on it. */
  note?: string | null;
  ruleText?: string | null;
  /** The earlier version this row was made from, with the note that asked for it. */
  previous?: (VersionLink & { note: string | null }) | null;
  /** The version made after this row, once it exists. */
  next?: VersionLink | null;
};

/** "v2": drawn on lists and on a detail. */
export const VersionChip = ({ version }: { version: number }) => <Chip kind="plain">{`v${version}`}</Chip>;

/** The revision lines of a detail; nothing for a v1 that was never revised. */
export function RevisionNote({ version, note, ruleText, previous, next }: RevisionProps) {
  if (!note && !previous && !next) return null;
  return (
    <section className="flex flex-col gap-2 rounded-hm bg-paper p-4">
      {note ? (
        <p>
          <strong>{`Revisi diminta pada v${version}:`}</strong> {note}
          {ruleText ? <span className="block type-caption text-text-2">{`Aturan yang belum lolos: ${ruleText}`}</span> : null}
        </p>
      ) : null}
      {previous ? (
        <p>
          {`Revisi dari v${previous.version}${previous.note ? `: ${previous.note}` : ''}`}{' '}
          <Link variant="action" href={previous.href}>
            {`Lihat v${previous.version}`}
          </Link>
        </p>
      ) : null}
      {next ? (
        <p>
          <Link variant="action" href={next.href}>
            {`Lihat v${next.version}`}
          </Link>
        </p>
      ) : null}
    </section>
  );
}
