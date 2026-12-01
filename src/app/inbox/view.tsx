'use client';

// AK-4b: the pieces of the approval inbox of the Desain Akrab (PDF pages 11 and 12), drawn once for /inbox
// and for the kit's sample. Client module only because react-aria's Link is one: the tabs and rows are links, the selected item is in the URL.
import { Link as AriaLink } from 'react-aria-components';

import { DenseTable, type Column } from '@/components/cards';
import { Chip, type ChipKind } from '@/components/data-state';
import { FOCUS, Link } from '@/components/ui';

export type ListRow = { key: string; title: string; meta: string; chip: { kind: ChipKind; text: string }; href: string; current: boolean };
export type FigureRow = { id: string; angka: string; nilai: string; sumber: string };

const CARD = 'flex flex-col gap-3 rounded-hm bg-paper p-4';
const SOURCES: [Column, ...Column[]] = [
  { key: 'angka', label: 'Angka di video' },
  { key: 'nilai', label: 'Nilai' },
  { key: 'sumber', label: 'Sumber' },
];

/** The page title, its one line and the data chip. */
export function InboxHeader({ line, at }: { line: string; at: string }) {
  return (
    <div className="mt-4 flex flex-col gap-2">
      <h1 className="type-h2 @min-[48rem]:type-display">Inbox persetujuan</h1>
      <p className="text-text-2">{line}</p>
      <div>
        <Chip kind="plain">Data per {at}</Chip>
      </div>
    </div>
  );
}

/** "Menunggu Anda, N" and "Semua, M": two links, not client state. */
export function InboxTabs({ tab, mine, all, hrefs, label = 'Saring permintaan' }: { tab: 'saya' | 'semua'; mine: number; all: number; hrefs: { saya: string; semua: string }; /** Unique on the page: the kit draws two. */ label?: string }) {
  const tabs = [
    { id: 'saya', text: `Menunggu Anda, ${mine}` },
    { id: 'semua', text: `Semua, ${all}` },
  ] as const;
  return (
    <nav aria-label={label} className="flex flex-wrap gap-2">
      {tabs.map((t) => (
        <AriaLink
          key={t.id}
          href={hrefs[t.id]}
          aria-current={tab === t.id ? 'page' : undefined}
          className={`type-label flex min-h-12 cursor-pointer items-center rounded-hm border px-3 ${FOCUS} ${tab === t.id ? 'border-accent bg-info-bg text-accent' : 'border-rule bg-paper text-ink data-hovered:bg-surface'}`}
        >
          {t.text}
        </AriaLink>
      ))}
    </nav>
  );
}

/** The list: each row title, meta line and status chip, the whole row one link. */
export function InboxList({ rows, label }: { rows: ListRow[]; label: string }) {
  return (
    <ul aria-label={label} className="flex flex-col gap-2">
      {rows.map((r) => (
        <li key={r.key}>
          <AriaLink
            href={r.href}
            aria-current={r.current ? 'true' : undefined}
            className={`flex min-h-12 cursor-pointer flex-col gap-1 rounded-hm border p-3 no-underline ${FOCUS} ${r.current ? 'border-accent bg-info-bg' : 'border-transparent bg-paper data-hovered:bg-surface'}`}
          >
            <span className="font-bold text-ink">{r.title}</span>
            <span className="type-caption text-text-2">{r.meta}</span>
            <span>
              <Chip kind={r.chip.kind}>{r.chip.text}</Chip>
            </span>
          </AriaLink>
        </li>
      ))}
    </ul>
  );
}

/** A white card of the detail: a question as its title, then the answer. */
export function Section({ question, children }: { question: string; children: React.ReactNode }) {
  return (
    <section className={CARD}>
      <h2 className="type-h3">{question}</h2>
      {children}
    </section>
  );
}

/** The top card of a detail: the decision as a question, and who asked for it and when. */
export function DetailHead({ chips, question, meta }: { chips: React.ReactNode; question: string; meta: string }) {
  return (
    <section className={CARD}>
      <div className="flex flex-wrap gap-2">{chips}</div>
      <h2 className="type-h2">{question}</h2>
      <p className="type-caption text-text-2">{meta}</p>
    </section>
  );
}

/** "Dari mana angka di video ini?": the claims the item cites, one row each. */
export function FigureTable({ rows }: { rows: FigureRow[] }) {
  return (
    <DenseTable
      columns={SOURCES}
      rows={rows.map((r) => ({ id: r.id, cells: { angka: <strong>{r.angka}</strong>, nilai: r.nilai, sumber: r.sumber } }))}
    />
  );
}

/** The phone's way back to the list: "N permintaan di inbox". Desktop shows the list beside the detail. */
export function BackToList({ count, href }: { count: number; href: string }) {
  return (
    <p className="@min-[64rem]:hidden">
      <Link variant="action" href={href}>
        {count} permintaan di inbox
      </Link>
    </p>
  );
}

/** A link that looks like the primary button: the decision is made on another screen. */
export function PrimaryLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <AriaLink
      href={href}
      className={`inline-flex min-h-13 w-fit max-w-full cursor-pointer items-center justify-center rounded-control bg-data px-5 text-center font-semibold text-paper no-underline data-hovered:bg-data-strong ${FOCUS}`}
    >
      {children}
    </AriaLink>
  );
}
