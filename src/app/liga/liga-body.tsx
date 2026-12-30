import { DataPanel } from '@/components/cards';
import { EmptyNote } from '@/components/data-state';
import type { Session } from '@/lib/auth/session';
import { count, dayLabel } from '@/lib/read/format';
import { crmAccess } from '@/lib/crm/access';
import { loadLeague, readerFor, Run, yesterdayOf } from '@/lib/read/load';
import { readListed, running } from '@/lib/ringkasan/reads';

import { Frame, leagueOf, LeagueBars, LeagueTable, NotRanked } from '../screens';

/** AI-7b: every readable depot that is open, ranked by omzet against its own usual. */
export async function LigaBody({ session }: { session: Session }) {
  const { reader } = readerFor(session);
  const run = new Run(reader, Date.now(), session.role, '/liga');
  const [d, crm, listed] = await Promise.all([loadLeague(run), crmAccess(session.token), readListed(run, yesterdayOf(run.now))]);
  const rows = leagueOf({ ...d.omzet, split: d.omzet.split && running(listed, d.omzet.split) }, d.scope.depots.filter((x) => !listed || listed.has(x.depotId)));
  const ranked = rows.filter((r) => r.pct !== null);

  return (
    <Frame title="Liga depot" run={run} crm={crm.kind === 'full' || crm.kind === 'aggregate' ? crm.kind : 'none'}>
      <h1 className="type-display mt-4">Liga depot kemarin, {dayLabel(d.day)}.</h1>
      <p className="mt-1 text-text-2">
        Peringkat menurut omzet dibanding biasanya depot itu sendiri: rata-rata hari yang sama 4 minggu sebelumnya. Depot yang punya
        target bulan ini dinilai dari laju omzet bulan ini terhadap targetnya (100% = sesuai target); depot tanpa target tetap
        dibanding biasanya.
      </p>
      {d.omzet.targetsDown ? (
        <p className="type-caption mt-1 text-label">
          Target bulan ini belum bisa dibaca, jadi semua depot dibandingkan dengan biasanya.
        </p>
      ) : null}
      <section className="mt-6">
        <h2 className="type-h2">Siapa memimpin dan siapa di dasar?</h2>
        <div className="mt-3">
          <DataPanel status={d.omzet.view.status}>
            <p className="mb-4 text-text-2">
              {count(ranked.length, 'depot')} diperingkat dari {count(rows.length, 'depot')} dalam cakupan Anda.
            </p>
            {ranked.length > 0 ? (
              <LeagueBars rows={ranked} />
            ) : (
              <EmptyNote title="Belum ada depot yang bisa diperingkat">Alasan tiap depot ada di bawah.</EmptyNote>
            )}
            <NotRanked rows={rows} />
          </DataPanel>
        </div>
      </section>
      <section className="mt-8 border-t border-ink pt-4">
        <h2 className="type-h3">Angka tiap depot</h2>
        <div className="mt-3">
          <DataPanel status={d.omzet.view.status} source={`% omzet ${dayLabel(d.day)} dari biasanya atau dari target (laju) · Sumber: Aplikasi Ops HYDROMART (P-01)`}>
            <LeagueTable rows={rows} />
          </DataPanel>
        </div>
      </section>
    </Frame>
  );
}
