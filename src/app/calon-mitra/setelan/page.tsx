import type { Metadata } from 'next';

import { prisma } from '@/lib/db';
import { CAPITAL, OWNERSHIP, RESPONSIVENESS, SERIOUSNESS, SOURCE, START_PLAN } from '@/lib/crm/labels';
import { FACTOR_KEYS, FACTOR_NAME, MAX_POINTS, type FactorKey } from '@/lib/crm/score';
import { getScoreSettings } from '@/lib/crm/settings';

import { resetPointsAction, setCostAction, setPointsAction, setThresholdsAction } from '../actions';
import { Act, Field, Pick, blocked, CrmFrame, one, openCrm, Result, SubNav, Submit } from '../ui';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Setelan calon mitra' };

const OPTION_LABELS: Record<FactorKey, Record<string, string>> = {
  modal: CAPITAL,
  lokasi: OWNERSHIP,
  keseriusan: SERIOUSNESS,
  waktu: START_PLAN,
  respons: RESPONSIVENESS,
};

/** AI-13b/c: the Hot/Warm thresholds and the points of every factor option (settings access only), and the weekly lead-source costs. */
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
  const settings = await Promise.all(access.legalEntities.map(async (e) => [e, await getScoreSettings({ db: prisma, legalEntityIds: ids }, e.id)] as const));
  return (
    <CrmFrame access={access}>
      <SubNav access={access} current="setelan" />
      <Result e={one(q.e)} ok={one(q.ok)} />
      <h1 className="type-display mt-4">Setelan calon mitra.</h1>

      <h2 className="type-h2 mt-8 border-t border-ink pt-4">Batas label</h2>
      <p className="mt-1 text-text-2">Skor 0 sampai 100. Panas bila skor mencapai batas Panas, Hangat bila mencapai batas Hangat, selain itu Dingin.</p>
      {access.settings ? (
        settings.map(([e, s]) => (
          <Act key={e.id} action={setThresholdsAction} hidden={{ legalEntityId: e.id }} className="mt-4 flex max-w-xl flex-wrap items-end gap-4">
            <p className="w-full font-semibold">{e.name}</p>
            <Field label="Batas Panas" name="hotMin" type="number" required min={1} max={100} defaultValue={s.thresholds.hotMin} />
            <Field label="Batas Hangat" name="warmMin" type="number" required min={0} max={99} defaultValue={s.thresholds.warmMin} />
            <Submit>Simpan batas</Submit>
          </Act>
        ))
      ) : (
        <>
          <ul className="mt-2">
            {settings.map(([e, s]) => (
              <li key={e.id}>
                {e.name}: Panas mulai {s.thresholds.hotMin}, Hangat mulai {s.thresholds.warmMin}.
              </li>
            ))}
          </ul>
          <p className="mt-2 text-text-2">Peran Anda tidak boleh mengubah batas ini.</p>
        </>
      )}

      <h2 className="type-h2 mt-8 border-t border-ink pt-4">Poin skor</h2>
      <p className="mt-1 text-text-2">
        Skor adalah jumlah poin dari lima faktor, paling tinggi {MAX_POINTS} poin tiap faktor. Setiap pilihan bernilai bilangan bulat 0 sampai {MAX_POINTS}. Menyimpan
        menghitung ulang skor semua calon mitra di badan hukum itu.
      </p>
      {settings.map(([e, s]) => (
        <section key={e.id} className="mt-4">
          <h3 className="type-h3">{e.name}</h3>
          {access.settings ? (
            <>
              <Act action={setPointsAction} hidden={{ legalEntityId: e.id }} className="mt-2 flex flex-col gap-4">
                {FACTOR_KEYS.map((key) => (
                  <fieldset key={key} className="grid grid-cols-1 gap-3 @min-[40rem]:grid-cols-3">
                    <legend className="type-label mb-1 text-ink">{FACTOR_NAME[key]}</legend>
                    {Object.entries(OPTION_LABELS[key]).map(([option, label]) => (
                      <Field key={option} label={label} name={`p_${key}_${option}`} type="number" required min={0} max={MAX_POINTS} defaultValue={(s.points[key] as Record<string, number>)[option]} />
                    ))}
                  </fieldset>
                ))}
                <div>
                  <Submit>Simpan poin</Submit>
                </div>
              </Act>
              <Act action={resetPointsAction} hidden={{ legalEntityId: e.id }} className="mt-3 flex">
                <Submit tone="secondary">Kembalikan ke bawaan</Submit>
              </Act>
            </>
          ) : (
            <ul className="mt-2">
              {FACTOR_KEYS.map((key) => (
                <li key={key}>
                  {FACTOR_NAME[key]}:{' '}
                  {Object.entries(OPTION_LABELS[key])
                    .map(([option, label]) => `${label} ${(s.points[key] as Record<string, number>)[option]}`)
                    .join(', ')}
                </li>
              ))}
            </ul>
          )}
        </section>
      ))}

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
