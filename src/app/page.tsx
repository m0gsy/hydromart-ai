import type { Metadata } from 'next';

import { DataPanel, KpiCard } from '@/components/cards';
import { EmptyNote } from '@/components/data-state';
import { Link } from '@/components/ui';
import { requireSession } from '@/lib/auth/session';
import { count, dayLabel, monthLabel, percent, rupiah, wibClock } from '@/lib/read/format';
import { networkUsual, topBottom } from '@/lib/read/league';
import { loadRingkasan, readerFor, Run } from '@/lib/read/load';

import { Approvals, Frame, Kpi, leagueOf, LeagueBars, NotRanked, SECTION } from './screens';

// Per request, always: built without the sign-in's addresses, this page would otherwise be
// prerendered as the redirect to "not set up" and stay that way whatever the server is given.
export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: 'Ringkasan' };

/** AI-7b: yesterday against each depot's own usual, the league, and what waits for a decision. */
export default async function Home() {
  const session = await requireSession('/');
  const { reader, webOrigin } = readerFor(session);
  const run = new Run(reader, Date.now(), session.role, '/');
  const d = await loadRingkasan(run);

  const omzet = d.series['P-01'];
  // A headline built from a remembered answer would read as fresh: keep it neutral then.
  const net = omzet.split && !omzet.view.remembered ? networkUsual(omzet.split, omzet.past).pct : null;
  const depots = d.scope.depots;
  const rows = leagueOf(omzet, depots);
  const { top, bottom } = topBottom(rows);
  const soFar = d.sofar.data?.value;
  const people = d.customers.data?.value;
  const noLeague = (
    <EmptyNote title="Belum ada depot yang bisa diperingkat">Alasan tiap depot ada di bawah.</EmptyNote>
  );
  const allInTop = <EmptyNote title="Semua depot yang diperingkat sudah ada di daftar teratas" />;
  const ranked = rows.filter((r) => r.pct !== null).length;

  return (
    <Frame section="Ringkasan" run={run} navLabel="Bagian">
      <h1 className="type-display mt-4">
        {net === null ? `Ringkasan kemarin, ${dayLabel(d.day)}.` : `Omzet kemarin, ${dayLabel(d.day)}, ${percent(net)} dari biasanya.`}
      </h1>
      <p className="type-caption mt-1 text-text-2">
        {depots.length > 0
          ? `${count(depots.length, 'depot')} dalam cakupan Anda: ${depots.map((x) => x.name).join(', ')}.`
          : 'Cakupan depot Anda belum terbaca.'}
      </p>

      <section className="mt-6">
        <h2 className="type-kicker border-b border-rule pb-2 text-label">Apa yang perlu Anda putuskan hari ini?</h2>
        <div className="mt-4">
          <Approvals status={d.approvals.status} data={d.approvals.data} webOrigin={webOrigin} at={d.approvals.asOf ?? run.now} />
        </div>
      </section>

      <section className={`mt-8 ${SECTION}`}>
        <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2">
          <h2 className="type-h2">Apakah kemarin, {dayLabel(d.day)}, seperti biasanya?</h2>
          <div className="type-caption">
            <DataPanel status={d.sofar.status}>
              {typeof soFar === 'number' ? (
                <p>
                  Hari ini s.d. {wibClock(d.sofar.asOf ?? run.now)}: <strong>{rupiah(soFar)}</strong>
                </p>
              ) : null}
            </DataPanel>
          </div>
        </div>
        <div className="mt-4 grid gap-6 @min-[48rem]:grid-cols-2 @min-[80rem]:grid-cols-4">
          <Kpi series={omzet} day={d.day} pick={(s) => s.total} />
          <Kpi series={d.series['P-07']} day={d.day} pick={(s) => s.total} />
          <Kpi series={d.series['G-01']} day={d.day} pick={(s) => s.total} />
          <KpiCard
            question="Berapa pelanggan baru bulan lalu?"
            label={`Pelanggan baru, ${monthLabel(d.month)}`}
            status={
              typeof people === 'number' || d.customers.status.state !== 'normal'
                ? d.customers.status
                : { state: 'empty', reason: 'Jawaban tidak memuat angkanya. Ini bukan nol.' }
            }
            value={typeof people === 'number' ? count(people, 'orang') : undefined}
            target="Angka orang hanya ada untuk bulan yang sudah ditutup, mulai tanggal 8 bulan berikutnya."
            source={`Sumber: Aplikasi Ops HYDROMART (C-01) · ${monthLabel(d.month)}`}
          />
        </div>
      </section>

      <div className={`mt-8 grid gap-8 @min-[64rem]:grid-cols-2 ${SECTION}`}>
        <section>
          <h2 className="type-h2">Siapa teratas kemarin?</h2>
          <p className="mt-1 mb-4 text-text-2">3 depot dengan omzet paling tinggi dari biasanya.</p>
          <DataPanel status={omzet.view.status}>{top.length > 0 ? <LeagueBars rows={top} /> : noLeague}</DataPanel>
        </section>
        <section>
          <h2 className="type-h2">Siapa terbawah kemarin?</h2>
          <p className="mt-1 mb-4 text-text-2">3 depot dengan omzet paling rendah dari biasanya.</p>
          <DataPanel status={omzet.view.status}>{bottom.length > 0 ? <LeagueBars rows={bottom} /> : ranked > 0 ? allInTop : noLeague}</DataPanel>
        </section>
        <div className="@min-[64rem]:col-span-2">
          <NotRanked rows={rows} />
          <p className="type-caption mt-2 text-label">
            % omzet {dayLabel(d.day)} dari rata-rata hari yang sama 4 minggu sebelumnya, per depot · Sumber: Aplikasi Ops HYDROMART
          </p>
          <Link variant="action" arrow href="/liga">
            Lihat semua depot
          </Link>
        </div>
      </div>
    </Frame>
  );
}
