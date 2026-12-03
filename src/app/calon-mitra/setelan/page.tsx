import type { Metadata } from 'next';

import { BAND } from '@/lib/attribution/labels';
import { prisma } from '@/lib/db';
import { CAPITAL, OWNERSHIP, RESPONSIVENESS, SERIOUSNESS, SOURCE, START_PLAN } from '@/lib/crm/labels';
import { FACTOR_KEYS, FACTOR_NAME, maxPoints, MAX_POINTS, MAX_SOURCE_POINTS, type FactorKey } from '@/lib/crm/score';
import { fetchLegacy, IMPORT_CAP, previewLegacy } from '@/lib/crm/legacy';
import { COSTED_SOURCES } from '@/lib/crm/cost';
import { getScoreSettings } from '@/lib/crm/settings';

import { importLegacyAction, resetPointsAction, setCostAction, setPointsAction, setThresholdsAction } from '../actions';
import { waCapsCard } from '../wa/caps-card';
import { Act, Field, Pick, blocked, CrmFrame, one, openCrm, Result, SubNav, Submit } from '../ui';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Setelan calon mitra' };

const OPTION_LABELS: Record<FactorKey, Record<string, string>> = {
  modal: CAPITAL,
  lokasi: OWNERSHIP,
  keseriusan: SERIOUSNESS,
  waktu: START_PLAN,
  respons: RESPONSIVENESS,
  sumber: BAND, // the band names of the attribution screens
};

/** AI-13b/c: the Hot/Warm thresholds and the points of every factor option (settings access only), and the weekly lead-source costs. */
export default async function SetelanPage({ searchParams }: { searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  const q = (await searchParams) ?? {};
  const { session, access } = await openCrm('/calon-mitra/setelan');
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
  // The dry run asks hydromart only when asked to (and only of settings access).
  const dry = access.settings && one(q.impor) === '1' ? await fetchLegacy(session.token) : null;
  const preview = dry?.kind === 'ok' ? await previewLegacy({ db: prisma, legalEntityIds: ids }, dry.apps) : null;
  const num = (key: string) => (/^[0-9]{1,6}$/.test(one(q[key]) ?? '') ? Number(one(q[key])) : null);
  const done = one(q.ok) === 'import' && num('n') !== null ? { t: num('t') ?? 0, n: num('n') ?? 0, a: num('a') ?? 0, p: num('p') ?? 0, d: num('d') ?? 0, x: num('x') ?? 0, e: num('e') ?? 0, r: num('r') ?? 0, z: num('z') ?? 0 } : null;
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
        Skor adalah jumlah poin dari lima faktor, paling tinggi {MAX_POINTS} poin tiap faktor, ditambah poin Sumber prospek (paling tinggi {MAX_SOURCE_POINTS}, bawaannya 0). Skor paling tinggi 100. Setiap pilihan bernilai bilangan bulat 0 sampai batas faktornya. Menyimpan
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
                      <Field key={option} label={label} name={`p_${key}_${option}`} type="number" required min={0} max={maxPoints(key)} defaultValue={(s.points[key] as Record<string, number>)[option]} />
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

      {access.settings ? (
        <>
          <h2 className="type-h2 mt-8 border-t border-ink pt-4">Impor lamaran lama</h2>
          <p className="mt-1 text-text-2">
            Lamaran waralaba yang masih terbuka di hydromart (Menunggu, Verifikasi dokumen, Survei) dibuat menjadi calon mitra, sekali jalan. Menunggu menjadi Lead Baru, dua lainnya menjadi Terkualifikasi.
            Jumlah dana yang ditulis pelamar hanya dipakai untuk memilih kisaran modal dan tidak disimpan. Yang sudah diimpor dilewati. Salinan di hydromart tidak dihapus di sini.
          </p>
          {done ? (
            <p role="status" className="mt-3 rounded-hm border border-rule p-3">
              Hasil impor dari {done.t} lamaran: {done.n} dibuat, {done.a} sudah ada, {done.p} tanpa nomor yang bisa dipakai, {done.d} nomornya sudah tercatat, {done.x} datanya kurang atau gagal, {done.e} lebih dari 12 bulan tanpa persetujuan (tidak diimpor).
              {done.r > 0 ? ` Masih tersisa ${done.r} lamaran: tekan Periksa lamaran lama, lalu impor lagi.` : ''}
              {done.z > 0 ? ` ${done.z} entri dari hydromart tidak bisa dibaca dan dilewati.` : ''}
            </p>
          ) : null}
          <form method="get" action="/calon-mitra/setelan" className="mt-3">
            <input type="hidden" name="impor" value="1" />
            <Submit tone="secondary">Periksa lamaran lama</Submit>
          </form>
          {dry && dry.kind !== 'ok' ? (
            <p role="alert" className="mt-3 rounded-hm border border-attention-fill bg-attention-bg p-3 text-attention-text">
              {dry.kind === 'forbidden' ? 'Hydromart menolak: peran Anda tidak boleh membaca lamaran lama.' : 'Lamaran lama belum bisa dibaca dari hydromart. Coba lagi sebentar.'}
            </p>
          ) : null}
          {preview ? (
            <div className="mt-3">
              <p>
                {preview.total} lamaran terbuka: {preview.byStage.PENDING} Menunggu, {preview.byStage.DOC_VERIFICATION} Verifikasi dokumen, {preview.byStage.SURVEY} Survei.
                {dry?.kind === 'ok' && dry.dropped > 0 ? ` ${dry.dropped} entri tidak bisa dibaca dan dilewati.` : ''}
              </p>
              <ul className="mt-2 list-disc pl-6">
                <li>{preview.importable} akan diimpor</li>
                <li>{preview.alreadyImported} sudah diimpor</li>
                <li>{preview.noPhone} tanpa nomor yang bisa dipakai</li>
                <li>{preview.duplicatePhone} nomornya sudah tercatat</li>
                <li>{preview.invalid} datanya kurang</li>
                <li>{preview.expiredNoConsent} Lebih dari 12 bulan tanpa persetujuan: tidak diimpor, ikut dihapus dari hydromart</li>
              </ul>
              {dry?.kind === 'ok' && dry.truncated ? <p className="mt-2">Lebih dari 2000 lamaran terbuka; impor bertahap.</p> : null}
              {preview.importable > IMPORT_CAP ? <p className="mt-2">Satu kali impor paling banyak {IMPORT_CAP} lamaran; sisanya diimpor pada putaran berikutnya.</p> : null}
              {preview.importable > 0 ? (
                <Act action={importLegacyAction} className="mt-3 flex max-w-xl flex-col gap-3">
                  {access.legalEntities.length > 1 ? (
                    <Pick label="Badan hukum tujuan" name="legalEntityId" options={entities} />
                  ) : (
                    <input type="hidden" name="legalEntityId" value={ids[0] ?? ''} />
                  )}
                  <div>
                    <Submit>Impor {Math.min(preview.importable, IMPORT_CAP)} lamaran</Submit>
                  </div>
                </Act>
              ) : null}
            </div>
          ) : null}
        </>
      ) : null}

      {access.settings ? await waCapsCard({ access, q }) : null}

      <h2 className="type-h2 mt-8 border-t border-ink pt-4">Biaya iklan mingguan</h2>
      <p className="mt-1 text-text-2">Biaya satu sumber untuk satu minggu (tulis tanggal Senin, atau hari mana pun di minggu itu). Mengisi ulang minggu yang sama menggantikan angkanya.</p>
      <Act action={setCostAction} className="mt-4 flex max-w-xl flex-col gap-3">
        {access.legalEntities.length > 1 ? (
          <Pick label="Badan hukum" name="legalEntityId" options={entities} />
        ) : (
          <input type="hidden" name="legalEntityId" value={ids[0] ?? ''} />
        )}
        <Field label="Minggu (tanggal)" name="weekStart" type="date" required />
        <Pick label="Sumber" name="source" options={Object.fromEntries(COSTED_SOURCES.map((s) => [s, SOURCE[s]]))} defaultValue="LEAD_ADS" />
        <Field label="Biaya (Rp, bilangan bulat)" name="amountIdr" type="number" required min={0} max={2000000000} />
        <div>
          <Submit>Simpan biaya</Submit>
        </div>
      </Act>
    </CrmFrame>
  );
}
