// AK-4a: the presentational pieces of the Ringkasan and Depot screens (Desain Akrab pages 7 to 10). They take
// ready view models, so the live blocks (blocks.tsx, depot-blocks.tsx) and the kit's samples draw the same thing.
// Every block is one white card on the grey page: its title is the question (questions.ts), with an optional link on
// the right and a caption under it.
import { Suspense } from 'react';

import { Loading, Chip, DataState, type DataStatus } from '@/components/data-state';
import { DailyChart, DivergingBars, RankedBars, SmallMultiples, type ChartMark, type Multiple } from '@/components/charts';
import { Reload } from '@/components/reload';
import { CaretRightIcon, ClockIcon, InfoIcon, WarningIcon } from '@/components/icons';
import { Link } from '@/components/ui';
import { percent, rupiahKira } from '@/lib/read/format';
import type { TargetRow } from '@/lib/ringkasan/model';

import { AskBox } from './ask-box';
import { Q } from './questions';

/** A white card, 16 px padded on a phone and 20 px on a desktop; no shadow. */
export const CARD = 'min-w-0 rounded-hm bg-paper p-4 @min-[64rem]:p-5';

export function Card({ title, caption, link, children }: { title: string; caption?: string; link?: { label: string; href: string }; children?: React.ReactNode }) {
  return (
    <section className={CARD}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 className="type-h2">{title}</h2>
        {link ? (
          <Link variant="action" href={link.href}>
            {link.label}
          </Link>
        ) : null}
      </div>
      {caption ? <p className="type-caption mt-1 text-text-2">{caption}</p> : null}
      <div className="mt-4">{children}</div>
    </section>
  );
}

/** A card whose block could not give its figures: the state stands in for them. */
export const CardState = ({ title, status }: { title: string; status: DataStatus }) => (
  <Card title={title}>
    <DataState status={status} />
  </Card>
);

/** A block's own Suspense: its loading state is the fallback, so a slow read never holds the page. */
export function Wait({ title, card = true, children }: { title: string; card?: boolean; children: React.ReactNode }) {
  const loading = <Loading label={title} sources="Aplikasi Ops HYDROMART" />;
  return <Suspense fallback={card ? <Card title={title}>{loading}</Card> : loading}>{children}</Suspense>;
}

/** The sentence under the title: the figure of yesterday, or the state that stands in for it. */
export function Sentence({ sentence, status }: { sentence: string | null; status?: DataStatus }) {
  return <div className="mt-2 max-w-3xl text-text-2">{status && status.state !== 'normal' ? <DataState status={status} /> : sentence ? <p>{sentence}</p> : null}</div>;
}

/**
 * "Data per 09.30 WIB, Rabu, 18 Nov 2026": basi (older than 15 minutes) is said in its own words. One row, on a phone too.
 * With `short` (the stored briefing) a fresh bar is a clock and ink text, the short line on a phone and the long one from 48rem.
 */
export function DataBar({ label, stale, action, short }: { label: string; stale: boolean; /** Another answer than "Muat ulang" (the stored briefing: compose now); null for none. */ action?: React.ReactNode; short?: string }) {
  return (
    <div className="mt-4 flex items-center justify-between gap-3 rounded-hm bg-info-bg p-3">
      <div className="min-w-0">
        {short && !stale ? (
          <p className="flex items-center gap-2 text-ink">
            <ClockIcon className="size-5 shrink-0" />
            <span className="@min-[48rem]:hidden">{short}</span>
            <span className="hidden @min-[48rem]:inline">{label}</span>
          </p>
        ) : (
          <Chip kind={stale ? 'stale' : 'note'}>{label}</Chip>
        )}
      </div>
      <div className="shrink-0">{action === undefined ? <Reload>Muat ulang</Reload> : action}</div>
    </div>
  );
}

export type Counter = {
  value: number | string | null;
  label: string;
  /** Orange while above 0 (what needs attention); else the data blue. */
  warn?: boolean;
  /** `ink`: a figure that is information, not what the page is asking for (the briefing's lead counts). */
  tone?: 'ink';
  /** The label on a phone, where the tile is narrower. */
  short?: string;
  /** Not drawn on a phone: the briefing has three tiles there. */
  hideOnPhone?: boolean;
};

/** One white strip of equal cells; a count that could not be read is a dash with its reason, never 0. */
export function Counters({ items }: { items: Counter[] }) {
  return (
    <dl className="mt-3 grid auto-cols-fr grid-flow-col divide-x divide-rule rounded-hm bg-paper">
      {items.map((c) => (
        <div key={c.label} className={`min-w-0 flex-col-reverse gap-1 p-3 ${c.hideOnPhone ? 'hidden @min-[48rem]:flex' : 'flex'}`}>
          <dt className="type-caption text-text-2">
            {c.short ? (
              <>
                <span className="@min-[48rem]:hidden">{c.short}</span>
                <span className="hidden @min-[48rem]:inline">{c.label}</span>
              </>
            ) : (
              c.label
            )}
          </dt>
          <dd className={`type-kpi whitespace-nowrap ${c.tone === 'ink' ? 'text-ink' : c.warn && typeof c.value === 'number' && c.value > 0 ? 'text-attention-text' : 'text-data'}`}>
            {c.value === null ? (
              <>
                <span aria-hidden="true">{'–'}</span>
                <span className="sr-only">belum terbaca</span>
              </>
            ) : (
              c.value
            )}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export type DecisionRow = { key: string; title: string; body?: React.ReactNode; meta: string; /** Absent: the row says its piece and has no button (a note, not a request). */ action?: { label: string; href: string }; /** AK-7a: "Minta revisi", for a post or an ad (decided in the inbox). */ second?: { label: string; href: string } };

/** What waits for a decision: one card, each item a bold title, its body, its source and one primary button. */
export function DecisionsView({ rows, depot = false, notes = [], states = [], title, link, inline = false }: { rows: DecisionRow[]; depot?: boolean; /** From 48rem each item is a row: words on the left, the button on the right (the briefing, PDF page 21). */ inline?: boolean; notes?: string[]; states?: DataStatus[]; /** Another title and link (the briefing's own). */ title?: string; link?: { label: string; href: string } }) {
  return (
    <Card title={title ?? (depot ? Q.decideDepot : Q.decide)} caption={Q.decideCaption} link={link ?? (depot ? undefined : { label: 'Buka inbox', href: '/inbox' })}>
      <div className="flex flex-col gap-3">
        {notes.map((n) => (
          <Chip key={n} kind="empty">
            {n}
          </Chip>
        ))}
        {states.map((s, i) => (
          <DataState key={i} status={s} />
        ))}
        {rows.length === 0 && notes.length === 0 && states.length === 0 ? <p className="text-text-2">Tidak ada yang menunggu keputusan Anda.</p> : null}
      </div>
      <ul className="divide-y divide-rule">
        {rows.map((r) => (
          <li key={r.key} className={`flex flex-col gap-2 py-4 first:pt-0 last:pb-0 ${inline ? '@min-[48rem]:flex-row @min-[48rem]:items-start @min-[48rem]:justify-between @min-[48rem]:gap-4' : ''}`}>
            <div className="flex min-w-0 flex-col gap-2">
              <h3 className="type-h3">{r.title}</h3>
              {r.body ? <div>{r.body}</div> : null}
              <p className="type-caption text-label">{r.meta}</p>
            </div>
            {r.action ? (
            <div className={inline ? 'mt-1 @min-[48rem]:shrink-0' : 'mt-1'}>
              <Link variant="primary" href={r.action.href} arrow={inline} className={inline ? 'w-full justify-center @min-[48rem]:w-auto' : ''}>
                {r.action.label}
              </Link>
              {r.second ? (
                <span className="ml-4">
                  <Link variant="action" href={r.second.href}>
                    {r.second.label}
                  </Link>
                </span>
              ) : null}
            </div>
            ) : null}
          </li>
          ),
        )}
      </ul>
    </Card>
  );
}

export type AlertRow = { key: string; title: string; body: string; source: string; /** Absent when the reader's HYDROMART role has no page to open: the row is then plain text. */ action?: { label: string; href: string }; /** Information, not a warning: the blue icon, and it is not counted under "Peringatan". */ info?: boolean };

/** One white card of rows, each with the orange warning icon, a source line and a text action. */
function RowShell({ action, actions, title, children }: { action?: { label: string; href: string }; actions: boolean; title: string; children: React.ReactNode }) {
  const cls = 'flex items-center gap-3 py-4 text-ink no-underline outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-data';
  return action ? (
    <a href={action.href} aria-label={actions ? `${title}. ${action.label}` : undefined} className={cls}>
      {children}
    </a>
  ) : (
    <div className={cls}>{children}</div>
  );
}

export function AlertsView({ rows, note, title, link, linked = false, actions = false }: { rows: AlertRow[]; note?: string; title?: string; link?: { label: string; href: string }; /** The row also says its action, in bold blue without underline (Ringkasan, PDF page 7); the whole row stays one link. */ actions?: boolean; /** The whole row is the link (the action's href), with a chevron and the icon in a circle (the briefing, PDF page 21). */ linked?: boolean }) {
  return (
    <Card title={title ?? Q.followUp} link={link}>
      {note ? <Chip kind="empty">{note}</Chip> : null}
      <ul className="divide-y divide-rule">
        {rows.map((a) =>
          linked ? (
            <li key={a.key}>
              <RowShell action={a.action} actions={actions} title={a.title}>
                <span className={`flex size-10 shrink-0 items-center justify-center rounded-pill ${a.info ? 'bg-info-bg text-accent' : 'bg-attention-bg text-attention-text'}`}>
                  {a.info ? <InfoIcon className="size-6" /> : <WarningIcon className="size-6" />}
                </span>
                <span className="flex min-w-0 flex-1 flex-col gap-1">
                  <span className="type-h3">{a.title}</span>
                  <span>{a.body}</span>
                  <span className="type-label text-label">{a.source}</span>
                  {actions && a.action ? <span className="font-semibold text-accent">{a.action.label}</span> : null}
                </span>
                {a.action ? <CaretRightIcon className="size-6 text-text-2" /> : null}
              </RowShell>
            </li>
          ) : (
          <li key={a.key} className="flex gap-3 py-4 first:pt-0 last:pb-0">
            {a.info ? <InfoIcon className="mt-0.5 size-6 shrink-0 text-accent" /> : <WarningIcon className="mt-0.5 size-6 shrink-0 text-attention-text" />}
            <div className="flex min-w-0 flex-col gap-1">
              <h3 className="type-h3">{a.title}</h3>
              <p>{a.body}</p>
              <p className="type-label text-label">{a.source}</p>
              {a.action ? (
                <div>
                  <Link variant="action" arrow href={a.action.href}>
                    {a.action.label}
                  </Link>
                </div>
              ) : null}
            </div>
          </li>
        ))}
      </ul>
    </Card>
  );
}

export type TodayModel = { omzet: string; orders: string; at: string; /** "Pembanding: jam yang sama kemarin Rp1,58 jt, 241 transaksi" */ compare?: string; /** "Pesanan terakhir masuk 09.28 WIB" */ last?: string; /** Depots with 0 orders although it is late (zeroOrderDepots), one row each. */ zero?: { name: string; usual: string }[] };

/** Today so far: always "belum lengkap", never a closed figure, with no comparison line (that comes with AI-AK6). */
export function TodayView({ model }: { model: TodayModel }) {
  return (
    <Card title={Q.today(model.at.replace(' WIB', ''))}>
      <p className="type-kpi">{model.omzet}</p>
      <p className="type-caption flex flex-wrap items-baseline gap-x-6 gap-y-1 text-text-2">
        <span>{model.orders}</span>
        {model.compare ? <span className="type-label">{model.compare}</span> : null}
      </p>
      <div className="mt-3 flex flex-col gap-2 rounded-hm bg-attention-bg p-3 text-attention-text">
        <Chip kind="partial">Hari berjalan, belum lengkap</Chip>
        <p>Angka hari ini dihitung sampai {model.at} dan akan terus bertambah sampai depot tutup.</p>
      </div>
      {(model.zero ?? []).map((z) => (
        <div key={z.name} className="mt-3 flex items-center gap-3">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-pill bg-attention-bg text-attention-text">
            <WarningIcon className="size-6" />
          </span>
          <p>
            <strong>{z.name}: 0 transaksi.</strong> Biasanya transaksi pertama sekitar {z.usual}.
          </p>
        </div>
      ))}
      {model.last ? <p className="type-caption mt-3 text-label">{model.last}</p> : null}
    </Card>
  );
}

/** "Apakah depot mencapai target kemarin?": the card around the target cards. */
export function TargetsView({ day, children }: { day: string; children: React.ReactNode }) {
  return (
    <Card title={Q.targets} caption={Q.targetsCaption(day)}>
      <div className="grid gap-4 @min-[48rem]:grid-cols-2 @min-[80rem]:grid-cols-5">{children}</div>
    </Card>
  );
}

export type RankModel = { ranked: TargetRow[]; noTarget: string[]; noData: string[]; current?: string; /** Depots whose yesterday is not complete (no daily close): left out of the ranking. */ incomplete?: string[]; /** Q-02: a short note under a depot's bar, by depot id ("quality hold"). */ notes?: Record<string, string> };

/** The league against each depot's daily target, in percent and in rupiah; depots without a target are named under it. */
export function RankView({ model, source }: { model: RankModel; source: string }) {
  const { ranked, noTarget, noData, current, incomplete = [], notes = {} } = model;
  return (
    <Card title={current ? Q.rankDepot : Q.rank}>
      <div className="flex flex-col gap-6">
        {ranked.length > 0 ? (
          <div className="grid min-w-0 gap-8 @min-[64rem]:grid-cols-2">
            <RankedBars league items={ranked.map((r) => ({ name: r.depotId === current ? `${r.name} (depot ini)` : r.name, value: r.pct, label: percent(r.pct), note: notes[r.depotId], current: r.depotId === current }))} />
            {current ? null : <DivergingBars items={ranked.map((r) => ({ name: r.name, value: r.gap, label: rupiahKira(r.gap, true) }))} />}
          </div>
        ) : (
          <Chip kind="empty">Belum ada depot yang bisa diperingkat</Chip>
        )}
        {noTarget.length > 0 ? <p className="type-caption text-text-2">Belum punya target, tidak diperingkat: {noTarget.join(', ')}.</p> : null}
        {noData.length > 0 ? <p className="type-caption text-text-2">Belum ada data kemarin: {noData.join(', ')}.</p> : null}
        {incomplete.length > 0 ? <p className="type-caption text-text-2">{incomplete.join(', ')} tidak diperingkat karena data belum lengkap.</p> : null}
        <p className="type-caption text-label">{source}</p>
      </div>
    </Card>
  );
}

/**
 * "Apa jawaban AI ...?": the question box, or the Mati state while the assistant's key is not set. `sample` (the kit)
 * stands in for the box with a made-up answer.
 */
export function AskView({ depot, ready, sample }: { depot?: string; ready: boolean; sample?: React.ReactNode }) {
  return (
    <Card title={depot ? Q.askDepot : Q.ask}>
      {ready ? (
        (sample ?? <AskBox depot={depot} />)
      ) : (
        <div className="flex flex-col items-start gap-2">
          <Chip kind="off">Mati</Chip>
          <p>Tanya AI belum dinyalakan</p>
        </div>
      )}
    </Card>
  );
}

export type ChartModel = {
  values: (number | null)[];
  target: number | null;
  partialLast: boolean;
  partialLabel: string;
  /** One label per day, "17 Nov". */
  labels: string[];
  /** At most 3: the notes drawn on the chart; the same list stands under it on a phone. */
  marks: (ChartMark & { date: string })[];
  targetLabel: string;
  gapLabel: (n: number) => string;
};

/** "Bagaimana omzet harian <bulan> dibanding target?": the month's chart, with HQ's notes. */
export function ChartView({ title, model, caption, summary, link, note }: { title: string; model: ChartModel; caption: string; /** The phone's sentence under the note list: the target line, the running day, the lowest and highest day. */ summary: string; link?: { label: string; href: string }; note?: string }) {
  return (
    <Card title={title} link={link}>
      {note ? <Chip kind="empty">{note}</Chip> : null}
      <DailyChart {...model} />
      {model.marks.length > 0 ? (
        <ol className="type-caption mt-4 flex flex-col gap-1 text-text-2 @min-[48rem]:hidden">
          {model.marks.map((m, i) => (
            <li key={`${m.date}-${i}`}>
              <strong className="text-ink">{i + 1}.</strong> {m.date}: {m.text}
            </li>
          ))}
        </ol>
      ) : null}
      <p className="type-caption mt-3 text-text-2 @min-[48rem]:hidden">{summary}</p>
      <p className="type-caption mt-2 text-label">{caption}</p>
    </Card>
  );
}

/** "Bagaimana tren tiap depot 14 hari terakhir?": one small chart per depot on one scale. */
export function TrendView({ items, caption }: { items: Multiple[]; caption: string }) {
  return (
    <Card title={Q.trend}>
      <SmallMultiples items={items} />
      <p className="type-caption mt-4 text-label">{caption}</p>
    </Card>
  );
}
