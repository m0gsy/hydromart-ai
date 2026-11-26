import type { Metadata } from 'next';

import { EmptyNote } from '@/components/data-state';
import { Link } from '@/components/ui';
import { picCandidates } from '@/lib/crm/pics';
import type { WeeklyNumbers } from '@/lib/crm/weekly';
import { prisma } from '@/lib/db';
import { withLegalEntities } from '@/lib/legal-entity-scope';
import { longDate } from '@/lib/read/format';

import { blocked, CrmFrame, one, openCrm, SubNav } from '../ui';
import { ReportView } from './report-view';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Laporan Sales mingguan' };

/** AI-26: the weekly Sales reports as stored, for the legal entities the person may see. */
export default async function LaporanPage({ searchParams }: { searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  const q = (await searchParams) ?? {};
  const { session, access } = await openCrm('/calon-mitra/laporan');
  const stop = blocked(access, true);
  if (stop || (access.kind !== 'full' && access.kind !== 'aggregate')) {
    return (
      <CrmFrame access={access}>
        <div className="mt-4">{stop}</div>
      </CrmFrame>
    );
  }
  const entities = access.legalEntities;
  // Only an entity the person is granted: anything else in ?be falls back to the first.
  const entity = entities.find((e) => e.id === one(q.be)?.toLowerCase()) ?? entities[0];
  if (!entity) {
    return (
      <CrmFrame access={access}>
        <SubNav access={access} current="laporan" />
        <div className="mt-4">
          <EmptyNote title="Belum ada badan hukum untuk laporan ini" />
        </div>
      </CrmFrame>
    );
  }
  const { weeks, report } = await withLegalEntities(prisma, [entity.id], async (tx) => {
    const weeks = await tx.salesReportRun.findMany({ orderBy: { weekStart: 'desc' }, take: 26, select: { weekStart: true } });
    // Only a week that is in the list: anything else in ?minggu falls back to the newest.
    const shown = weeks.find((w) => w.weekStart === one(q.minggu))?.weekStart ?? weeks[0]?.weekStart;
    const report = shown ? await tx.salesReportRun.findUnique({ where: { legalEntityId_weekStart: { legalEntityId: entity.id, weekStart: shown } } }) : null;
    return { weeks, report };
  });
  const people = report ? await picCandidates(session.token) : [];
  return (
    <CrmFrame access={access}>
      <SubNav access={access} current="laporan" />
      <h1 className="type-display mt-4">Laporan Sales mingguan</h1>
      {entities.length > 1 ? (
        <p className="mt-2 flex flex-wrap gap-x-4">
          {entities.map((e) => (
            <Link key={e.id} variant="action" href={`/calon-mitra/laporan?be=${e.id}`} aria-current={e.id === entity.id ? 'page' : undefined} className={e.id === entity.id ? 'font-semibold no-underline' : ''}>
              {e.name}
            </Link>
          ))}
        </p>
      ) : (
        <p className="mt-2 text-text-2">{entity.name}</p>
      )}
      {report ? (
        <>
          <nav aria-label="Minggu" className="mt-4 flex flex-wrap gap-x-4 gap-y-1">
            {weeks.map((w) => (
              <Link key={w.weekStart} variant="action" href={`/calon-mitra/laporan?be=${entity.id}&minggu=${w.weekStart}`} aria-current={w.weekStart === report.weekStart ? 'page' : undefined} className={w.weekStart === report.weekStart ? 'font-semibold no-underline' : ''}>
                {longDate(w.weekStart)}
              </Link>
            ))}
          </nav>
          <ReportView numbers={report.numbers as unknown as WeeklyNumbers} narrative={report.narrative} source={report.narrativeSource} me={session.sub} people={people} />
        </>
      ) : (
        <div className="mt-4">
          <EmptyNote title="Belum ada laporan mingguan" />
        </div>
      )}
    </CrmFrame>
  );
}
