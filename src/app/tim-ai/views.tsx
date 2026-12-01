// AK-4d: the presentational pieces of the three Tim AI screens (Desain Akrab pages 20 to 25). They take ready view models,
// so the live blocks (blocks.tsx) and the kit's samples draw the same thing. Cards stand on the grey page.
import { Chip, type ChipKind } from '@/components/data-state';
import { ArrowLeftIcon, CaretRightIcon, ClockIcon, CoinsIcon, FileTextIcon, PlayCircleIcon, TrayIcon, WarningIcon } from '@/components/icons';
import { Link } from '@/components/ui';
import { NEAR_CAP, STATUS, type Filter, type StatusId } from '@/lib/agents/tim';

import { Card, CARD } from '../ringkasan/views';
import { AgentIcon } from './agent-icon';
import { TQ } from './questions';

const ICON = { tray: TrayIcon, clock: ClockIcon, coins: CoinsIcon, file: FileTextIcon } as const;

export const StatusPill = ({ status }: { status: StatusId }) => <Chip kind={STATUS[status].kind as ChipKind}>{STATUS[status].text}</Chip>;

// ---------- Briefing ----------

export type ResultRow = { key: string; icon: keyof typeof ICON; title: string; value: string; compare: string; source: string };

/** "Hasil kerja tim kemarin": only rows whose figures exist today, each with its comparison and its source. */
export function ResultsView({ caption, rows, note }: { caption: string; rows: ResultRow[]; note?: string }) {
  return (
    <Card title={TQ.results} caption={caption}>
      {note ? <Chip kind="empty">{note}</Chip> : null}
      <ul className="divide-y divide-rule">
        {rows.map((r) => {
          const Icon = ICON[r.icon];
          return (
            <li key={r.key} className="flex gap-3 py-4 first:pt-0 last:pb-0">
              <span className="flex size-10 shrink-0 items-center justify-center rounded-pill bg-info-bg text-accent">
                <Icon className="size-6" />
              </span>
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                  <h3 className="type-h3">{r.title}</h3>
                  <p className="type-h3">{r.value}</p>
                </div>
                <p>{r.compare}</p>
                <p className="type-caption text-label">{r.source}</p>
              </div>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

export type OffRow = { id: string; name: string; text: string };

/** "Info lainnya": a switched-off or locked agent has no figures for yesterday, said as an empty state with the reason. */
export function OffAgentsView({ rows }: { rows: OffRow[] }) {
  return (
    <Card title={TQ.other}>
      <ul className="divide-y divide-rule">
        {rows.map((r) => (
          <li key={r.id} className="flex flex-col items-start gap-2 py-4 first:pt-0 last:pb-0">
            <h3 className="type-h3">{TQ.offAgent(r.name)}</h3>
            <Chip kind="empty">{TQ.noData}</Chip>
            <p>{r.text}</p>
          </li>
        ))}
      </ul>
    </Card>
  );
}

// ---------- List ----------

const KPI_ICON = { coins: CoinsIcon, play: PlayCircleIcon, warning: WarningIcon } as const;
export type Kpi = { question: string; icon: keyof typeof KPI_ICON; value: string; lines: string[]; note?: string; warn?: boolean };

/** Three figures on one white strip (the fourth, the approval rate, comes with AI-AK9). */
export function KpiStrip({ items }: { items: Kpi[] }) {
  return (
    <div className="mt-4 grid divide-y divide-rule rounded-hm bg-paper @min-[64rem]:grid-cols-3 @min-[64rem]:divide-x @min-[64rem]:divide-y-0">
      {items.map((k) => {
        const Icon = KPI_ICON[k.icon];
        return (
        <section key={k.question} className="flex min-w-0 flex-col gap-1 p-4 @min-[64rem]:p-5">
          <h2 className="type-label flex items-center gap-2 text-text-2">
            <Icon className="size-5 shrink-0" />
            {k.question}
          </h2>
          <p className={`type-kpi ${k.warn ? 'text-attention-text' : 'text-data'}`}>{k.value}</p>
          {k.lines.map((l) => (
            <p key={l}>{l}</p>
          ))}
          {k.note ? <p className="type-caption text-label">{k.note}</p> : null}
        </section>
        );
      })}
    </div>
  );
}

const TAB = 'inline-flex min-h-12 items-center border-b-2 px-3 font-semibold';
const PILL = 'inline-flex min-h-12 shrink-0 items-center rounded-pill border px-4 font-semibold @min-[64rem]:rounded-none @min-[64rem]:border-0 @min-[64rem]:border-b-2 @min-[64rem]:px-3';

/**
 * "Semua agen (N)", "Perlu dicek (N)", "Dijeda atau mati (N)": links, so the page is server-rendered per filter. Tabs on a
 * desktop, pills in a scrolling row on a phone ("Semua, 11"), where "Hentikan semua agen" moves to the page's end.
 */
export function FilterBar({ counts, current, stopAll, label = 'Saring agen' }: { counts: Record<Filter, number>; current: Filter; stopAll: React.ReactNode; /** The kit shows several on one page: each landmark needs its own name. */ label?: string }) {
  const tabs: [Filter, string, string, string][] = [
    ['semua', `Semua agen (${counts.semua})`, `Semua, ${counts.semua}`, '/tim-ai'],
    ['dicek', `Perlu dicek (${counts.dicek})`, `Perlu dicek, ${counts.dicek}`, '/tim-ai?tampil=dicek'],
    ['dijeda', `Dijeda atau mati (${counts.dijeda})`, `Dijeda atau mati, ${counts.dijeda}`, '/tim-ai?tampil=dijeda'],
  ];
  return (
    <div className="flex items-center justify-between gap-3 py-2 @min-[64rem]:border-b @min-[64rem]:border-rule @min-[64rem]:py-0">
      <nav aria-label={label} className="flex min-w-0 gap-2 overflow-x-auto @min-[64rem]:gap-1">
        {tabs.map(([id, wide, narrow, href]) => (
          <a key={id} href={href} aria-current={id === current ? 'page' : undefined} className={`${PILL} ${id === current ? 'border-accent bg-info-bg text-accent' : 'border-rule text-ink @min-[64rem]:border-transparent'}`}>
            <span className="@min-[64rem]:hidden">{narrow}</span>
            <span className="hidden @min-[64rem]:inline">{wide}</span>
          </a>
        ))}
      </nav>
      <div className="hidden pb-2 @min-[64rem]:block">{stopAll}</div>
    </div>
  );
}

export type AgentRowView = {
  id: string;
  name: string;
  boss: string;
  status: StatusId;
  /** "18 Nov 07.55 WIB", or null: "Belum ada kerja tercatat". */
  lastAt: string | null;
  /** The read of the last work failed: "tidak terbaca", not "Belum ada kerja tercatat". */
  lastUnreadable?: boolean;
  spent: string;
  cap: string | null;
  percent: number | null;
  /** Where the running cap stands on the bar, 0 to 100. */
  pacePct: number | null;
  /** The switch, or what stands in for it. */
  control: React.ReactNode;
};

const COLS = '@min-[64rem]:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.5fr)_minmax(0,1fr)_6rem]';

export function CapBar({ percent, pacePct }: { percent: number | null; pacePct?: number | null }) {
  if (percent === null) return null;
  const near = percent >= NEAR_CAP;
  return (
    <div aria-hidden="true" className="relative h-3 w-full overflow-hidden rounded-sm bg-range">
      <div className={`absolute inset-y-0 left-0 ${near ? 'bg-attention-fill' : 'bg-data'}`} style={{ width: `${Math.min(100, percent)}%` }} />
      {pacePct != null ? <div className="absolute inset-y-0 w-0.5 bg-ink" style={{ left: `min(${Math.max(0, pacePct)}%, calc(100% - 2px))` }} /> : null}
    </div>
  );
}

function CostCell({ r }: { r: AgentRowView }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <CapBar percent={r.percent} pacePct={r.pacePct} />
      {r.cap === null ? (
        <p>
          <strong>{r.spent}</strong>, tanpa plafon sendiri
        </p>
      ) : (
        <>
          <p>
            <strong>{r.spent}</strong> dari {r.cap}
          </p>
          {r.percent !== null ? (
            <p className={r.percent >= NEAR_CAP ? 'font-semibold text-attention-text' : 'text-text-2'}>
              {r.percent}% plafon{r.percent >= NEAR_CAP ? ', hampir habis' : ''}
            </p>
          ) : null}
        </>
      )}
    </div>
  );
}

const Label = ({ children }: { children: string }) => <span className="type-caption text-label @min-[64rem]:sr-only">{children}</span>;

/** The agents as a table on a desktop and as cards on a phone (PDF page 23): on a phone the header row is the link to the agent. */
export function TeamList({ rows }: { rows: AgentRowView[] }) {
  return (
    <div>
      <div aria-hidden="true" className={`type-label hidden gap-4 border-b border-rule bg-surface px-5 py-3 text-text-2 @min-[64rem]:grid ${COLS}`}>
        <span>Agen</span>
        <span>Status</span>
        <span>Kerja terakhir</span>
        <span>Biaya bulan ini vs plafon</span>
        <span>Saklar</span>
        <span />
      </div>
      <ul aria-label="Daftar agen" className="divide-y divide-rule">
        {rows.map((r) => (
          <li key={r.id} className={`grid gap-3 px-4 py-4 @min-[64rem]:items-center @min-[64rem]:gap-4 @min-[64rem]:px-5 ${COLS}`}>
            <a href={`/tim-ai/${r.id}`} className="flex min-w-0 items-center gap-3 text-ink no-underline outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-data">
              <AgentIcon id={r.id} />
              <span className="flex min-w-0 flex-1 flex-col">
                <h3 className="type-h3">{r.name}</h3>
                <span className="type-caption text-text-2">Atasan: {r.boss}</span>
              </span>
              <CaretRightIcon className="size-6 text-text-2 @min-[64rem]:hidden" />
            </a>
            <div className="flex flex-col items-start gap-1">
              <StatusPill status={r.status} />
            </div>
            <div className="flex flex-col gap-1">
              <Label>Kerja terakhir</Label>
              <p>{r.lastUnreadable ? 'Kerja terakhir tidak terbaca' : (r.lastAt ?? 'Belum ada kerja tercatat')}</p>
            </div>
            <div className="flex flex-col gap-1">
              <Label>Biaya bulan ini vs plafon</Label>
              <CostCell r={r} />
            </div>
            <div className="flex flex-col gap-1">{r.control}</div>
            <div className="hidden @min-[64rem]:block">
              <Link variant="secondary" href={`/tim-ai/${r.id}`} aria-label={`Lihat agen ${r.name}`}>
                Lihat
              </Link>
            </div>
          </li>
        ))}
      </ul>
      {rows.length === 0 ? <p className="p-5 text-text-2">Tidak ada agen untuk saringan ini.</p> : null}
    </div>
  );
}

/** The team list's white card; the filter bar sits on top of it. */
export const ListCard = ({ bar, children, label = 'Agen' }: { bar: React.ReactNode; children: React.ReactNode; label?: string }) => (
  <section className="overflow-hidden rounded-hm bg-paper" aria-label={label}>
    <div className="px-4 @min-[64rem]:px-5">{bar}</div>
    {children}
  </section>
);

// ---------- Detail ----------

export function AgentHead({ id, crumb, name, description, boss, chips, headline, control, caption }: { id: string; crumb: React.ReactNode; name: string; description: string; boss: string; chips: React.ReactNode; headline: string; control: React.ReactNode; caption: string }) {
  return (
    <>
      <p className="mt-4 flex items-center gap-2">
        <ArrowLeftIcon className="size-5 shrink-0 text-accent" />
        <span>{crumb}</span>
      </p>
      <div className={`mt-4 flex flex-col gap-3 ${CARD}`}>
        <div className="flex items-start gap-4">
          <AgentIcon id={id} size="large" />
          <div className="flex min-w-0 flex-col gap-1">
            <h1 className="type-display">Agen {name}</h1>
            <p className="text-text-2">
              {description} Atasan: {boss}.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">{chips}</div>
        <p className="type-h3 max-w-prose">{headline}</p>
        {control}
        <p className="type-caption text-label">{caption}</p>
      </div>
    </>
  );
}

/** In-page anchors; a tab whose section is not shown is not given. */
export function AnchorTabs({ tabs, label = 'Bagian halaman' }: { tabs: { id: string; label: string }[]; label?: string }) {
  return (
    <nav aria-label={label} className="mt-4 flex flex-wrap gap-1 rounded-hm bg-paper px-2">
      {tabs.map((t, i) => (
        <a key={t.id} href={`#${t.id}`} aria-current={i === 0 ? 'true' : undefined} className={`${TAB} ${i === 0 ? 'border-accent text-accent' : 'border-transparent text-ink'}`}>
          {t.label}
        </a>
      ))}
    </nav>
  );
}

export type CostModel = {
  spent: string;
  cap: string | null;
  percent: number | null;
  pacePct: number | null;
  lastMonth: string | null;
  runningCap: string | null;
  over: boolean | null;
  upTo: string;
  today: string;
  source: string;
};

export function CostView({ m }: { m: CostModel }) {
  return (
    <section id="ringkasan" className={`scroll-mt-4 ${CARD}`}>
      <h2 className="type-h2">{TQ.costMonth}</h2>
      <div className="mt-4 flex flex-col items-start gap-2">
        <div className="w-full max-w-[28rem]">
          <CapBar percent={m.percent} pacePct={m.pacePct} />
        </div>
        <p>
          <strong>{m.spent}</strong>
          {m.cap === null ? ', tanpa plafon sendiri' : ` dari ${m.cap}`}
        </p>
        {m.percent !== null ? <p className={m.percent >= NEAR_CAP ? 'font-semibold text-attention-text' : 'text-text-2'}>{m.percent}% plafon</p> : null}
        {m.lastMonth ? <p className="text-text-2">{m.lastMonth}</p> : null}
        {m.runningCap ? (
          <p className="text-text-2">
            Plafon berjalan s.d. {m.upTo} {m.runningCap}, jadi {m.over ? 'di atas' : 'di bawah'} laju.
          </p>
        ) : null}
        <Chip kind="partial">{m.today} belum lengkap</Chip>
        <p className="type-caption text-label">{m.source}</p>
      </div>
    </section>
  );
}

export type LogRow = { id: string; at: string; text: string; outcome: { kind: ChipKind; text: string } };

export function LogView({ rows, stamp }: { rows: LogRow[]; stamp: string }) {
  return (
    <section id="log" className={`scroll-mt-4 ${CARD}`}>
      <h2 className="type-h2">{TQ.log}</h2>
      {rows.length === 0 ? (
        <div className="mt-3 flex flex-col items-start gap-2">
          <Chip kind="empty">Belum ada pekerjaan</Chip>
        </div>
      ) : (
        <ul className="mt-3 divide-y divide-rule">
          {rows.map((r) => (
            <li key={r.id} className="flex flex-wrap items-start justify-between gap-2 py-3 first:pt-0 last:pb-0">
              <div className="flex min-w-0 flex-col gap-1">
                <p className="type-label">{r.at}</p>
                <p className="type-h3">{r.text}</p>
              </div>
              <Chip kind={r.outcome.kind}>{r.outcome.text}</Chip>
            </li>
          ))}
        </ul>
      )}
      <p className="type-caption mt-3 text-label">{stamp}</p>
    </section>
  );
}

export type PlaybookRow = { id: string; version: number; body: string; since: string };

export function PlaybookView({ agent, rows, empty, children }: { agent: string; rows: PlaybookRow[]; empty: string | null; children?: React.ReactNode }) {
  return (
    <section id="playbook" className={`scroll-mt-4 ${CARD}`}>
      <h2 className="type-h2">{TQ.playbook}</h2>
      {empty ? <p className="mt-3 text-text-2">{empty}</p> : null}
      <ul className="mt-3 divide-y divide-rule">
        {rows.map((p) => (
          <li key={p.id} className="flex gap-3 py-3 first:pt-0 last:pb-0">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-pill bg-info-bg text-accent">
              <FileTextIcon className="size-6" />
            </span>
            <div className="flex min-w-0 flex-col gap-1">
              <h3 className="type-h3">
                Playbook {agent} <span className="text-accent">v{p.version}</span>
              </h3>
              <pre className="whitespace-pre-wrap font-[inherit]">{p.body}</pre>
              <p className="type-caption text-label">{p.since}</p>
            </div>
          </li>
        ))}
      </ul>
      {children}
    </section>
  );
}

export type Example = { kind: 'approved' | 'rejected'; chip: string; title: string; note?: string };

export function ExamplesView({ rows }: { rows: Example[] }) {
  return (
    <section id="contoh" className={`scroll-mt-4 ${CARD}`}>
      <h2 className="type-h2">{TQ.examples}</h2>
      <div className="mt-3 flex flex-col gap-3">
        {rows.map((e) => (
          <article key={e.kind} className={`flex flex-col items-start gap-2 rounded-hm border p-4 ${e.kind === 'rejected' ? 'border-attention-fill' : 'border-rule'}`}>
            <Chip kind={e.kind === 'rejected' ? 'attention' : 'complete'}>{e.chip}</Chip>
            <h3 className="type-h3">{e.title}</h3>
            {e.note ? (
              <p>
                <strong>Alasan ditolak:</strong> {e.note}
              </p>
            ) : null}
          </article>
        ))}
        {rows.length === 0 ? <p className="text-text-2">Belum ada hasil yang diputuskan.</p> : null}
      </div>
    </section>
  );
}

/** An extra card under the PDF's own (targets, cap form, finance flags): same white card, an id for the page's anchors. */
export function Section({ id, title, children }: { id?: string; title: string; children: React.ReactNode }) {
  return (
    <section id={id} className={`scroll-mt-4 ${CARD}`}>
      <h2 className="type-h2">{title}</h2>
      <div className="mt-3 flex flex-col gap-3">{children}</div>
    </section>
  );
}
