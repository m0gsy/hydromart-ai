import type { Metadata } from 'next';

import { EmptyNote, Note } from '@/components/data-state';
import { Link } from '@/components/ui';
import { getAssumptions } from '@/lib/area/read';
import { prisma } from '@/lib/db';
import { getProspect } from '@/lib/crm/queries';
import { wibDate } from '@/lib/read/format';
import { defaultInput, parameterRows, parseRunInput, simulate } from '@/lib/sim/depot';

import { saveSimulationAction } from '../../actions';
import { Act, blocked, CrmFrame, Field, one, openCrm, Pick, Result, Submit } from '../../ui';
import { Disclaimer, MonthlyTable, PACKAGE_NAME, ParamTable, prospectusLine, Scenarios, versionLine } from './view';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Simulasi usaha' };

/** AI-16: the simulation of a depot for one calon mitra. Internal: Sales shows it only as the print view, with the prospectus. */
export default async function SimulasiPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await params;
  const q = (await searchParams) ?? {};
  const { access } = await openCrm(`/calon-mitra/${id}/simulasi`);
  const stop = blocked(access, false);
  if (stop || access.kind !== 'full') {
    return (
      <CrmFrame access={access}>
        <div className="mt-4">{stop}</div>
      </CrmFrame>
    );
  }
  const p = await getProspect(prisma, access.legalEntities.map((e) => e.id), id);
  const back = (
    <p className="mt-4">
      <Link variant="action" href={`/calon-mitra/${id}`}>
        Kembali ke calon mitra
      </Link>
    </p>
  );
  if (!p) {
    return (
      <CrmFrame access={access}>
        {back}
        <div className="mt-4">
          <EmptyNote title="Calon mitra tidak ditemukan di badan hukum Anda" />
        </div>
      </CrmFrame>
    );
  }
  const a = await getAssumptions(prisma, wibDate(Date.now()).slice(0, 7));
  const active = p.handovers.find((h) => h.status === 'ACTIVE') ?? null;
  const rows = parameterRows(a, active?.versionLabel ?? null);
  const input = parseRunInput((k) => one(q[k]), defaultInput(rows));
  const run = simulate(rows, input);
  const printQuery = new URLSearchParams(Object.entries(q).flatMap(([k, v]) => (typeof v === 'string' && k !== 'e' && k !== 'ok' ? [[k, v]] : [])));
  const hidden = {
    id,
    package: input.package,
    gallonsPerDay: String(input.gallonsPerDay),
    shareGrosir: String(input.shareGrosir),
    shareAgen: String(input.shareAgen),
    shareDepot: String(input.shareDepot),
    investmentIdr: input.investmentIdr === null ? '' : String(input.investmentIdr),
  };
  return (
    <CrmFrame access={access}>
      {back}
      <h1 className="type-display mt-2">Simulasi usaha depot</h1>
      <p className="mt-1 text-text-2">{p.fullName}. Alat internal Sales. Tunjukkan ke calon mitra hanya bersama prospektus yang sudah diserahkan.</p>
      <Result e={one(q.e)} ok={one(q.ok)} d={one(q.d)} />
      <p className="mt-3">{prospectusLine(active)}</p>
      <p className="mt-1">{await versionLine(a.version, a.effectiveFrom)}</p>
      <Disclaimer rows={rows} />

      <form method="get" className="mt-4 flex max-w-xl flex-col gap-3">
        <Pick label="Paket" name="package" options={PACKAGE_NAME} defaultValue={input.package} />
        <Field label="Galon per hari per depot" name="gallonsPerDay" defaultValue={Number.isFinite(input.gallonsPerDay) ? input.gallonsPerDay : ''} />
        <fieldset className="grid gap-3">
          <legend className="type-label text-ink">Bauran penjualan (%): Grosir / Agen / Depot (eceran)</legend>
          <Field label="Grosir" name="shareGrosir" defaultValue={input.shareGrosir} />
          <Field label="Agen" name="shareAgen" defaultValue={input.shareAgen} />
          <Field label="Depot (eceran)" name="shareDepot" defaultValue={input.shareDepot} />
        </fieldset>
        <Field label="Modal awal (Rp)" name="investmentIdr" defaultValue={input.investmentIdr ?? ''} hint="Paket Grup: isi total untuk semua depot. Kosongkan untuk memakai angka HQ" />
        <div>
          <Submit>Hitung</Submit>
        </div>
      </form>
      <p className="mt-3">
        <Link variant="action" href="/data-pasar/asumsi">
          Lihat dan ubah asumsi
        </Link>
      </p>

      {run.ok ? (
        <>
          <Scenarios result={run.result} />
          <MonthlyTable scenario={run.result.scenarios.dasar} />
          <div className="mt-6 flex flex-wrap items-center gap-4">
            <Act action={saveSimulationAction} hidden={hidden} className="flex">
              <Submit tone="secondary">Simpan simulasi ini</Submit>
            </Act>
            <Link variant="action" href={`/calon-mitra/${id}/simulasi/cetak?${printQuery}`}>
              Buka tampilan cetak
            </Link>
          </div>
        </>
      ) : (
        <div className="mt-6">
          <Note title="Isian belum bisa dihitung" look="border-attention-fill bg-attention-bg">
            {`Isian simulasi tidak valid: ${run.reason}.`}
          </Note>
        </div>
      )}
      <ParamTable rows={rows} />
    </CrmFrame>
  );
}
