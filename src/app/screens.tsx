// The pieces of the three screens (Ringkasan, Liga, Depot), from what lib/read loaded. Server
// components: numbers come from the read API; the only arithmetic here is the average and
// the division behind "% dari biasanya" (lib/read/league.ts).
import type { Trouble } from '@/lib/read/client';
import { TROUBLE_TEXT } from '@/lib/read/status';
import { Decision, DenseTable, KpiCard } from '@/components/cards';
import { RankedBars } from '@/components/charts';
import { Chip, DataState, Loading, Note, type DataStatus } from '@/components/data-state';
import { WarningIcon } from '@/components/icons';
import { Masthead, type NavItem } from '@/components/shell';
import { Link } from '@/components/ui';
import { addDays, change, count, dayLabel, dayMonth, isUuid, longDate, percent, rupiah, wibClock, wibDate, weekdayName } from '@/lib/read/format';
import { comparisonDays, leagueRows, percentOfUsual, usual, WEEKS_BACK, type LeagueRow, type Split } from '@/lib/read/league';
import type { Run, Series, SplitMetric } from '@/lib/read/load';
import type { PendingApprovals } from '@/lib/read/types';

export const NAV: NavItem[] = [
  { label: 'Ringkasan', href: '/' },
  { label: 'Liga depot', href: '/liga' },
  { label: 'Inbox', href: '/inbox' },
  { label: 'Tim AI', href: '/tim-ai' },
  { label: 'Asisten', href: '/asisten' },
  { label: 'Data pasar', href: '/data-pasar' },
  { label: 'Wilayah', href: '/wilayah' },
  { label: 'Klaim', href: '/klaim' },
  { label: 'Konten', href: '/konten' },
  { label: 'Kelola situs', href: '/kelola-situs' },
  { label: 'Pesaing', href: '/pesaing' },
  // AI-11: the CS inbox, only while WhatsApp number 2 is switched on (the same test as waConfig's: WA2_ENABLED true or 1).
  ...(['true', '1'].includes((process.env.WA2_ENABLED ?? '').trim().toLowerCase()) ? [{ label: 'CS', href: '/cs' }] : []),
  // AI-17: the ad campaign registry, only while ATTRIBUTION_ENABLED is set.
  ...(['true', '1'].includes((process.env.ATTRIBUTION_ENABLED ?? '').trim().toLowerCase()) ? [{ label: 'Iklan', href: '/iklan' }] : []),
];

/** The sections, with Calon mitra for whoever the CRM lets in (crmAccess is not none). */
export const CRM_NAV: NavItem[] = [...NAV, { label: 'Calon mitra', href: '/calon-mitra' }];

export const SECTION = 'border-t border-ink pt-4';
const SOURCE = 'Sumber: Aplikasi Ops HYDROMART';

/** The page's frame: masthead, the outage banner, then the page. */
export function Frame({ section, run, navLabel, crm = false, children }: { section: string; run: Run; navLabel: string; crm?: boolean; children: React.ReactNode }) {
  const today = wibDate(run.now);
  const at = wibClock(run.dataAt);
  return (
    <div className="@container bg-surface px-4 py-4 @min-[64rem]:px-8">
      <Masthead
        section={section}
        items={crm ? CRM_NAV : NAV}
        meta={`${longDate(today)} · data per ${at} · sumber: Aplikasi Ops HYDROMART · kemarin: ${dayLabel(addDays(today, -1))}`}
        metaShort={`${dayLabel(today)} · data per ${at}`}
        navLabel={navLabel}
      />
      {run.firstTrouble ? <Outage since={run.firstTrouble.at} why={run.firstTrouble.why} what={[...run.troubles]} /> : null}
      <main>{children}</main>
      <Footer role={run.ctx.role} />
    </div>
  );
}

/** Mode gangguan: what is down and since when; what is shown instead is marked basi. */
export function Outage({ since, why, what }: { since: number; why: Trouble; what: string[] }) {
  return (
    <div className="mt-4">
      <Note title="Mode gangguan: sebagian data tidak bisa dibaca" icon={<WarningIcon />} look="border-attention-fill bg-attention-bg">
        <p>
          Data dari Aplikasi Ops HYDROMART tidak bisa dibaca sejak {wibClock(since)}: {TROUBLE_TEXT[why]}. Yang gagal dimuat:{' '}
          {what.join(', ')}.
        </p>
        <p className="mt-1">
          Angka yang masih ada adalah jawaban baik terakhir dan ditandai basi dengan waktunya. Yang belum pernah terbaca ditulis
          kosong, bukan nol.
        </p>
      </Note>
    </div>
  );
}

type Fmt = (n: number) => string;
const NOUN: Record<SplitMetric, { question: string; label: string; fmt: Fmt }> = {
  'P-01': { question: 'Berapa omzet kemarin dibanding biasanya?', label: 'Omzet', fmt: rupiah },
  'P-07': { question: 'Berapa pesanan selesai kemarin?', label: 'Pesanan selesai', fmt: (n) => count(n, 'pesanan') },
  'G-01': { question: 'Berapa galon terjual kemarin?', label: 'Galon terjual', fmt: (n) => count(n, 'galon') },
};

/**
 * One KPI card of yesterday against the same weekday of the four weeks before. `pick` takes
 * the number out of a split: the network total, or one depot's value.
 */
export function Kpi({
  series,
  day,
  pick,
  missing,
}: {
  series: Series;
  day: string;
  pick: (s: Split) => number | undefined;
  /** What to say when the answer does not have the number (a depot absent that day). */
  missing?: string;
}) {
  const { question, label, fmt } = NOUN[series.metric];
  const heading = { question, label: `${label}, ${dayLabel(day)}` };
  const { status } = series.view;
  const value = series.split ? pick(series.split) : undefined;
  // Empty, hidden and denied answers (and a depot the answer leaves out) show their state, never 0.
  if (value === undefined) {
    const none: DataStatus =
      status.state === 'normal' || status.state === 'stale' || status.state === 'partial'
        ? { state: 'empty', reason: missing ?? 'Jawaban tidak memuat angka ini. Ini bukan nol.' }
        : status;
    return <KpiCard {...heading} status={none} />;
  }
  const pasts = series.past.map((s) => (s ? (pick(s) ?? null) : null));
  const u = usual(pasts);
  const pct = u ? percentOfUsual(value, u.avg) : null;
  const days = u?.days ?? pasts.filter((p) => p !== null).length;
  const weekday = weekdayName(day);
  const lastWeek = pasts[0] ?? null;
  const diff = lastWeek === null ? null : change(value, lastWeek);
  return (
    <KpiCard
      {...heading}
      status={status}
      value={fmt(value)}
      target={
        u && pct !== null
          ? `${percent(pct)} dari biasanya ${fmt(u.avg)}`
          : `Belum ada pembanding: ${days} dari ${WEEKS_BACK} hari ${weekday} sebelumnya terbaca`
      }
      bullet={u && pct !== null ? { value, target: u.avg, max: Math.max(value, u.avg) * 1.1 } : undefined}
      comparisons={[
        {
          label: `${weekday} lalu, ${dayMonth(comparisonDays(day)[0] as string)}`,
          value: lastWeek === null ? 'belum terbaca' : fmt(lastWeek),
          note: diff ?? undefined,
        },
        { label: `Biasanya (${days} ${weekday} sebelumnya)`, value: u ? fmt(u.avg) : 'belum ada' },
      ]}
      source={`${SOURCE} (${series.metric}) · ${dayLabel(day)} · data per ${wibClock(series.view.asOf ?? 0)}`}
    />
  );
}

/** Ranked bars of "% dari biasanya" for the rows given (already ranked). */
export function LeagueBars({ rows, current }: { rows: LeagueRow[]; current?: string }) {
  return (
    <RankedBars
      league
      line="biasanya / sesuai laju target (100%)"
      items={rows.map((r) => ({
        name: `${r.rank}. ${r.name}`,
        value: r.pct as number,
        label: percent(r.pct as number),
        note:
          r.basis === 'target'
            ? `omzet ${rupiah(r.value as number)}, bulan ini ${percent(r.targetPct as number)} dari target (laju)`
            : `omzet ${rupiah(r.value as number)}, biasanya ${rupiah(r.avg as number)}`,
        current: r.depotId === current,
      }))}
    />
  );
}

/** The depots left out of the ranking, each with its reason. */
export function NotRanked({ rows }: { rows: LeagueRow[] }) {
  const left = rows.filter((r) => r.pct === null);
  if (left.length === 0) return null;
  return (
    <ul className="type-caption mt-2 text-label">
      {left.map((r) => (
        <li key={r.depotId}>
          {r.name} tidak diperingkat ({r.why})
        </li>
      ))}
    </ul>
  );
}

/** The whole league as a table, each depot a link to its page. */
export function LeagueTable({ rows }: { rows: LeagueRow[] }) {
  return (
    <DenseTable
      columns={[
        { key: 'depot', label: 'Depot' },
        { key: 'rank', label: 'Peringkat', numeric: true },
        { key: 'value', label: 'Omzet kemarin', numeric: true },
        { key: 'avg', label: 'Biasanya', numeric: true },
        { key: 'pct', label: '% dari biasanya / % dari target (laju)', numeric: true },
      ]}
      rows={rows.map((r) => ({
        id: r.depotId,
        cells: {
          depot: isUuid(r.depotId) ? <Link href={`/depot/${r.depotId}`}>{r.name}</Link> : r.name,
          rank: r.rank ?? '-',
          value: r.value === null ? 'tidak ada data' : rupiah(r.value),
          avg: r.avg === null ? 'belum ada' : rupiah(r.avg),
          pct:
            r.pct === null ? (
              <Chip kind="empty">Tidak diperingkat</Chip>
            ) : r.basis === 'target' ? (
              `${percent(r.pct)} dari target (laju; ${percent(r.targetPct as number)} dari target bulan ini)`
            ) : (
              percent(r.pct)
            ),
        },
      }))}
    />
  );
}

const QUEUES: Record<string, string> = {
  priceOverrides: 'perubahan harga',
  refunds: 'refund',
  expenses: 'pengeluaran',
  settlements: 'setoran kas',
  leave: 'pengajuan cuti',
  kasbon: 'kasbon',
  franchiseApplications: 'calon mitra waralaba',
  approvals: 'persetujuan lain',
};

/** A link into hydromart-digital's web, only for a path on that origin. */
export const webLink = (origin: string, href: string): string | null =>
  href.startsWith('/') && !href.startsWith('//') ? `${origin}${href}` : null;

/** What waits for this person's decision: counts and links. The AI web never decides. */
export function Approvals({
  status,
  data,
  webOrigin,
  at,
}: {
  status: DataStatus;
  data: PendingApprovals | null;
  webOrigin: string;
  at: number;
}) {
  const waiting = (data?.queues ?? []).filter((q) => (q.count ?? 0) > 0 || q.error);
  const total = waiting.reduce((sum, q) => sum + (q.count ?? 0), 0);
  return (
    <DataState status={status}>
      <p className="mb-4 text-text-2">
        {waiting.length === 0
          ? 'Tidak ada persetujuan yang menunggu Anda.'
          : `${count(total, 'persetujuan')} menunggu Anda${waiting.some((q) => q.error) ? ', ditambah antrean yang belum bisa dibaca' : ''}.`}
      </p>
      <ol>
        {waiting.map((q, i) => {
          const link = webLink(webOrigin, q.href);
          const name = QUEUES[q.key] ?? q.key;
          return (
            <Decision
              key={q.key}
              n={i + 1}
              label="Menunggu persetujuan Anda"
              title={q.count === null ? `Antrean ${name}: belum lengkap` : `${count(q.count, 'item')} ${name}`}
              meta={`${SOURCE} · data per ${wibClock(at)}`}
              actions={
                link ? (
                  <Link variant="action" arrow href={link}>
                    Buka di HYDROMART
                  </Link>
                ) : null
              }
            >
              {q.error ? (
                <Chip kind="attention">Belum lengkap: antrean ini belum bisa dibaca</Chip>
              ) : q.oldestAt ? (
                `Yang paling lama diajukan ${dayMonth(wibDate(Date.parse(q.oldestAt)))}.`
              ) : null}
            </Decision>
          );
        })}
      </ol>
    </DataState>
  );
}

/** The league of one omzet series: every depot with its percent, or none while the answer has no numbers. */
export function leagueOf(series: Series, depots: { depotId: string; name: string }[]): LeagueRow[] {
  return series.split ? leagueRows(depots, series.split, series.past, series.targets, series.targetShare) : [];
}

const PLAIN_LINK =
  'inline-flex min-h-12 items-center text-accent underline underline-offset-4 outline-none hover:text-data-strong focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-data';

/** Who is signed in, and the way out. */
export function Footer({ role }: { role: string }) {
  return (
    <footer className={`mt-10 flex flex-wrap items-center gap-x-6 ${SECTION}`}>
      <p className="type-caption text-label">Masuk dengan peran {role} di hydromart-digital. Halaman ini hanya membaca.</p>
      <a href="/health" className={PLAIN_LINK}>
        Cek sehat
      </a>
      <form method="post" action="/api/keluar">
        <button type="submit" className={`${PLAIN_LINK} cursor-pointer`}>
          Keluar
        </button>
      </form>
    </footer>
  );
}

/** While a page waits for the read API: a still frame, never a number (the Memuat state). */
export function LoadingFrame() {
  return (
    <main className="mx-auto max-w-2xl px-5 py-7">
      <h1 className="sr-only">Memuat</h1>
      <Loading label="Memuat data" sources="Aplikasi Ops HYDROMART" />
    </main>
  );
}
