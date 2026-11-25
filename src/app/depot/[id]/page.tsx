import type { Metadata } from 'next';

import { DataPanel } from '@/components/cards';
import { Chip, EmptyNote } from '@/components/data-state';
import { Link } from '@/components/ui';
import { requireSession } from '@/lib/auth/session';
import { count, dayLabel, percent } from '@/lib/read/format';
import { loadDepot, readerFor, Run } from '@/lib/read/load';
import { requestHref } from '@/lib/read/status';

import { Frame, Kpi, leagueOf, LeagueBars, NotRanked, SECTION } from '../../screens';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: 'Depot' };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** AI-7b: one depot from the split answers. A depot outside the caller's scope is a denied state. */
export default async function DepotPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const here = UUID.test(id) ? `/depot/${id}` : '/liga';
  const session = await requireSession(here);
  const { reader } = readerFor(session);
  const run = new Run(reader, Date.now(), session.role, here);
  const d = await loadDepot(run);

  const depot = UUID.test(id) ? d.scope.depots.find((x) => x.depotId === id.toLowerCase()) : undefined;
  const code = d.scope.view.data?.depots?.find((x) => x.depotId === depot?.depotId)?.code ?? null;
  const rows = depot ? leagueOf(d.series['P-01'], d.scope.depots) : [];
  const mine = rows.find((r) => r.depotId === depot?.depotId);
  const ranked = rows.filter((r) => r.pct !== null);

  return (
    <Frame section="Depot" run={run} navLabel="Bagian">
      <p className="mt-4">
        <Link href="/liga">Semua depot</Link> / {depot?.name ?? 'Depot'}
      </p>
      {!depot ? (
        <section className="mt-4">
          {d.scope.view.data === null ? (
            // The scope answer itself is missing: say why instead of guessing who may read what.
            <DataPanel title="Depot ini" status={d.scope.view.status} />
          ) : (
            <DataPanel
              title="Depot ini"
              status={{
                state: 'denied',
                role: session.role,
                title: 'Depot ini di luar cakupan Anda',
                reason: 'Anda tidak punya akses ke depot ini, atau depotnya tidak ada.',
                requestHref: requestHref('depot ini'),
              }}
            />
          )}
        </section>
      ) : (
        <>
          <div className="mt-2 flex flex-wrap gap-2">{code ? <Chip kind="plain">{code}</Chip> : null}</div>
          <h1 className="type-h2 mt-2 @min-[48rem]:type-display">
            {depot.name}:{' '}
            {mine?.pct != null ? `omzet kemarin ${percent(mine.pct)} dari biasanya.` : 'omzet kemarin belum bisa dibandingkan.'}
          </h1>
          <section className={`mt-8 ${SECTION}`}>
            <h2 className="type-h2">Bagaimana depot ini kemarin, {dayLabel(d.day)}?</h2>
            <div className="mt-4 grid gap-6 @min-[48rem]:grid-cols-3">
              {(['P-01', 'P-07', 'G-01'] as const).map((metric) => (
                <Kpi
                  key={metric}
                  series={d.series[metric]}
                  day={d.day}
                  pick={(s) => s.byDepot.get(depot.depotId)}
                  missing="Depot ini tidak ada di jawaban kemarin. Ini bukan nol."
                />
              ))}
            </div>
          </section>
          <section className={`mt-8 ${SECTION}`}>
            <h2 className="type-h2">Di mana posisi depot ini di liga kemarin?</h2>
            <div className="mt-3">
              <DataPanel status={d.series['P-01'].view.status}>
                <p className="mb-4 text-text-2">
                  {mine?.rank != null
                    ? `Peringkat ${mine.rank} dari ${count(ranked.length, 'depot')} yang diperingkat.`
                    : `Depot ini tidak diperingkat (${mine?.why ?? 'tidak ada data'}).`}
                </p>
                {ranked.length > 0 ? <LeagueBars rows={ranked} current={depot.depotId} /> : <EmptyNote>Belum ada depot yang bisa diperingkat.</EmptyNote>}
                <NotRanked rows={rows.filter((r) => r.depotId !== depot.depotId)} />
              </DataPanel>
            </div>
          </section>
        </>
      )}
    </Frame>
  );
}
