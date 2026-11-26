import type { Metadata } from 'next';

import { prisma } from '@/lib/db';
import { SOURCE } from '@/lib/crm/labels';
import { getThresholds } from '@/lib/crm/settings';

import { setCostAction, setThresholdsAction } from '../actions';
import { Act, Field, Pick, blocked, CrmFrame, one, openCrm, Result, SubNav, Submit } from '../ui';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Setelan calon mitra' };

/** AI-13b: the Hot/Warm thresholds (settings access only) and the weekly lead-source costs. */
export default async function SetelanPage({ searchParams }: { searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  const q = (await searchParams) ?? {};
  const { access } = await openCrm('/calon-mitra/setelan');
  const stop = blocked(access, false);
  if (stop || access.kind !== 'full') {
    return (
      <CrmFrame access={access}>
        <div className="mt-4">{stop}</div>
      </CrmFrame>
    );
  }
  const ids = access.legalEntities.map((e) => e.id);
  const entities = Object.fromEntries(access.legalEntities.map((e) => [e.id, e.name]));
  const thresholds = await Promise.all(access.legalEntities.map(async (e) => [e, await getThresholds({ db: prisma, legalEntityIds: ids }, e.id)] as const));
  return (
    <CrmFrame access={access}>
      <SubNav access={access} current="setelan" />
      <Result e={one(q.e)} ok={one(q.ok)} />
      <h1 className="type-display mt-4">Setelan calon mitra.</h1>

      <h2 className="type-h2 mt-8 border-t border-ink pt-4">Batas label</h2>
      <p className="mt-1 text-text-2">Skor 0 sampai 100. Panas bila skor mencapai batas Panas, Hangat bila mencapai batas Hangat, selain itu Dingin.</p>
      {access.settings ? (
        thresholds.map(([e, t]) => (
          <Act key={e.id} action={setThresholdsAction} hidden={{ legalEntityId: e.id }} className="mt-4 flex max-w-xl flex-wrap items-end gap-4">
            <p className="w-full font-semibold">{e.name}</p>
            <Field label="Batas Panas" name="hotMin" type="number" required min={1} max={100} defaultValue={t.hotMin} />
            <Field label="Batas Hangat" name="warmMin" type="number" required min={0} max={99} defaultValue={t.warmMin} />
            <Submit>Simpan batas</Submit>
          </Act>
        ))
      ) : (
        <>
          <ul className="mt-2">
            {thresholds.map(([e, t]) => (
              <li key={e.id}>
                {e.name}: Panas mulai {t.hotMin}, Hangat mulai {t.warmMin}.
              </li>
            ))}
          </ul>
          <p className="mt-2 text-text-2">Peran Anda tidak boleh mengubah batas ini.</p>
        </>
      )}

      <h2 className="type-h2 mt-8 border-t border-ink pt-4">Biaya sumber per minggu</h2>
      <p className="mt-1 text-text-2">Biaya satu sumber untuk satu minggu (tulis tanggal Senin, atau hari mana pun di minggu itu). Mengisi ulang minggu yang sama menggantikan angkanya.</p>
      <Act action={setCostAction} className="mt-4 flex max-w-xl flex-col gap-3">
        {access.legalEntities.length > 1 ? (
          <Pick label="Badan hukum" name="legalEntityId" options={entities} />
        ) : (
          <input type="hidden" name="legalEntityId" value={ids[0] ?? ''} />
        )}
        <Field label="Minggu (tanggal)" name="weekStart" type="date" required />
        <Pick label="Sumber" name="source" options={SOURCE} defaultValue="LEAD_ADS" />
        <Field label="Biaya (Rp, bilangan bulat)" name="amountIdr" type="number" required min={0} max={2000000000} />
        <div>
          <Submit>Simpan biaya</Submit>
        </div>
      </Act>
    </CrmFrame>
  );
}
