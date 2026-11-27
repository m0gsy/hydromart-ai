import type { Metadata } from 'next';

import { Note } from '@/components/data-state';
import { getAssumptions } from '@/lib/area/read';
import { prisma } from '@/lib/db';
import { getProspect } from '@/lib/crm/queries';
import { getRun } from '@/lib/crm/simulation';
import { wibDate } from '@/lib/read/format';
import { defaultInput, parameterRows, parseRunInput, royaltyNote, simulate } from '@/lib/sim/depot';

import { blocked, one, openCrm } from '../../../ui';
import { Disclaimer, MonthlyTable, ParamTable, prospectusLine, Scenarios, versionLine } from '../view';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Simulasi usaha depot (cetak)' };

/** AI-16: the only view a calon mitra may see (on paper or PDF, shown by Sales), and only with a recorded prospectus handover. */
export default async function CetakPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await params;
  const q = (await searchParams) ?? {};
  const { access } = await openCrm(`/calon-mitra/${id}/simulasi/cetak`);
  const stop = blocked(access, false);
  if (stop || access.kind !== 'full') return <main className="px-4 py-4">{stop}</main>;
  const ids = access.legalEntities.map((e) => e.id);
  const p = await getProspect(prisma, ids, id);
  const active = p?.handovers.find((h) => h.status === 'ACTIVE') ?? null;
  if (!p || !active) {
    return (
      <main className="px-4 py-4">
        <Note title="Cetak tersedia setelah prospektus diserahkan dan dicatat.">Catat serah terima prospektus di halaman calon mitra dulu.</Note>
      </main>
    );
  }
  const runId = one(q.run);
  const saved = runId ? await getRun(prisma, ids, id, runId) : null;
  if (runId && !saved) {
    return (
      <main className="px-4 py-4">
        <Note title="Simulasi tidak ditemukan di badan hukum Anda">Buka simulasi dari halaman calon mitra.</Note>
      </main>
    );
  }
  // A saved run is printed only under the prospectus it was computed with: shown with today's
  // prospectus line it would claim figures that version never carried.
  if (saved && saved.prospectusVersionLabel !== active.versionLabel) {
    return (
      <main className="px-4 py-4">
        <Note title="Simulasi tersimpan ini tidak cocok dengan prospektus yang berlaku.">
          {`${saved.prospectusVersionLabel ? `Disimpan dengan prospektus versi ${saved.prospectusVersionLabel}` : 'Disimpan sebelum serah terima prospektus'}; yang berlaku sekarang versi ${active.versionLabel}. Hitung ulang simulasi, lalu cetak dari sana.`}
        </Note>
      </main>
    );
  }
  const a = await getAssumptions(prisma, wibDate(Date.now()).slice(0, 7));
  const rows = saved ? saved.parameters : parameterRows(a, active.versionLabel);
  const input = saved ? saved.inputs : parseRunInput((k) => one(q[k]), defaultInput(rows));
  const run = simulate(rows, input);
  const version = saved ? (saved.parametersVersion === null ? 'Parameter: nilai bawaan kode.' : `Parameter versi ${saved.parametersVersion}.`) : await versionLine(a.version, a.effectiveFrom);
  return (
    <main className="mx-auto max-w-4xl px-4 py-4 print:max-w-none print:px-0">
      <p className="type-caption text-label print:hidden">Tekan Ctrl+P lalu pilih Simpan sebagai PDF.</p>
      <h1 className="type-display mt-2">Simulasi usaha depot untuk {p.fullName}</h1>
      <p className="mt-3">{prospectusLine(active)}</p>
      <p className="mt-1">{version}</p>
      <Disclaimer rows={rows} />
      <p className="mt-2">{royaltyNote(rows)}</p>
      <ParamTable rows={rows} />
      {run.ok ? (
        <>
          <Scenarios result={run.result} />
          <MonthlyTable scenario={run.result.scenarios.dasar} />
        </>
      ) : (
        <div className="mt-6">
          <Note title="Isian belum bisa dihitung">{`Isian simulasi tidak valid: ${run.reason}.`}</Note>
        </div>
      )}
    </main>
  );
}
