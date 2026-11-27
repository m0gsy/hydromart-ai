import type { Metadata } from 'next';

import { EmptyNote } from '@/components/data-state';
import { Link } from '@/components/ui';
import { prisma } from '@/lib/db';
import { getRun } from '@/lib/crm/simulation';
import { dayLabel, wibClock, wibDate } from '@/lib/read/format';
import { simulate } from '@/lib/sim/depot';

import { blocked, CrmFrame, openCrm } from '../../../ui';
import { Disclaimer, MonthlyTable, PACKAGE_NAME, ParamTable, Scenarios } from '../view';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Simulasi usaha tersimpan' };

/** AI-16: a saved run, drawn from its own snapshot of the parameters, never today's. */
export default async function SavedRunPage({ params }: { params: Promise<{ id: string; runId: string }> }) {
  const { id, runId } = await params;
  const { access } = await openCrm(`/calon-mitra/${id}/simulasi/${runId}`);
  const stop = blocked(access, false);
  if (stop || access.kind !== 'full') {
    return (
      <CrmFrame access={access}>
        <div className="mt-4">{stop}</div>
      </CrmFrame>
    );
  }
  const run = await getRun(prisma, access.legalEntities.map((e) => e.id), id, runId);
  const sim = run ? simulate(run.parameters, run.inputs) : null;
  return (
    <CrmFrame access={access}>
      <p className="mt-4">
        <Link variant="action" href={`/calon-mitra/${id}`}>
          Kembali ke calon mitra
        </Link>
      </p>
      {!run || !sim || !sim.ok ? (
        <div className="mt-4">
          <EmptyNote title="Simulasi tidak ditemukan di badan hukum Anda" />
        </div>
      ) : (
        <>
          <h1 className="type-display mt-2">Simulasi usaha depot</h1>
          <p role="status" className="mt-3 rounded-hm border border-rule p-3">
            Disimpan pada {dayLabel(wibDate(run.createdAt))}, {wibClock(run.createdAt)}, memakai parameter {run.parametersVersion === null ? 'bawaan kode' : `versi ${run.parametersVersion}`}.
            {run.prospectusVersionLabel ? ` Prospektus versi ${run.prospectusVersionLabel}.` : ' Saat itu belum ada serah terima prospektus.'} {PACKAGE_NAME[run.inputs.package]}, {run.inputs.gallonsPerDay} galon per hari.
          </p>
          <p className="mt-2">
            <Link variant="action" href={`/calon-mitra/${id}/simulasi/cetak?run=${runId}`}>
              Cetak simulasi ini
            </Link>
          </p>
          <Disclaimer rows={run.parameters} />
          <Scenarios result={sim.result} />
          <MonthlyTable scenario={sim.result.scenarios.dasar} />
          <ParamTable rows={run.parameters} />
        </>
      )}
    </CrmFrame>
  );
}
