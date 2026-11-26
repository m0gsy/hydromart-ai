import type { Metadata } from 'next';

import { prisma } from '@/lib/db';
import { summary } from '@/lib/crm/queries';

import { SummaryView } from '../summary-view';
import { blocked, CrmFrame, openCrm, SubNav } from '../ui';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Ringkasan calon mitra' };

/** AI-13b: counts per stage, PIC and source, cost per lead and the data quality. Aggregate access may open it. */
export default async function RingkasanPage() {
  const { session, access } = await openCrm('/calon-mitra/ringkasan');
  const stop = blocked(access, true);
  if (stop || (access.kind !== 'full' && access.kind !== 'aggregate')) {
    return (
      <CrmFrame access={access}>
        <div className="mt-4">{stop}</div>
      </CrmFrame>
    );
  }
  const s = await summary(prisma, access.legalEntities.map((e) => e.id), new Date());
  return (
    <CrmFrame access={access}>
      <SubNav access={access} current="ringkasan" />
      <SummaryView s={s} me={session.sub} />
    </CrmFrame>
  );
}
