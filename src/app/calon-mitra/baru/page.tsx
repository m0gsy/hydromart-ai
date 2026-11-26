import type { Metadata } from 'next';

import { Link } from '@/components/ui';
import { CAPITAL, OWNERSHIP, SOURCE, START_PLAN } from '@/lib/crm/labels';
import { picCandidates } from '@/lib/crm/pics';

import { createProspectAction } from '../actions';
import { Act, Field, Pick, picOptions, blocked, CrmFrame, one, openCrm, Result, SubNav, Submit } from '../ui';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Calon mitra baru' };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** AI-13b: the lead form. A number already held answers with a link to that calon mitra. */
export default async function BaruPage({ searchParams }: { searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  const q = (await searchParams) ?? {};
  const { session, access } = await openCrm('/calon-mitra/baru');
  const stop = blocked(access, false);
  if (stop || access.kind !== 'full') {
    return (
      <CrmFrame access={access}>
        <div className="mt-4">{stop}</div>
      </CrmFrame>
    );
  }
  const dup = one(q.dup);
  const people = await picCandidates(session.token);
  return (
    <CrmFrame access={access}>
      <SubNav access={access} current="baru" />
      <Result e={one(q.e)} />
      {dup && UUID.test(dup) ? (
        <p role="alert" className="mt-4 rounded-hm border border-attention-fill bg-attention-bg p-3 text-attention-text">
          Nomor WhatsApp itu sudah tercatat.{' '}
          <Link href={`/calon-mitra/${dup}`}>Buka calon mitra yang sudah ada</Link>
        </p>
      ) : null}
      <h1 className="type-display mt-4">Calon mitra baru.</h1>
      <Act action={createProspectAction} className="mt-4 flex max-w-2xl flex-col gap-4">
        {access.legalEntities.length > 1 ? (
          <Pick label="Badan hukum" name="legalEntityId" options={Object.fromEntries(access.legalEntities.map((e) => [e.id, e.name]))} />
        ) : (
          <input type="hidden" name="legalEntityId" value={access.legalEntities[0]?.id ?? ''} />
        )}
        <Field label="Nama lengkap" name="fullName" required maxLength={120} />
        <fieldset className="flex flex-col gap-3">
          <legend className="type-label text-ink">Nomor WhatsApp (satu atau lebih)</legend>
          {[0, 1, 2].map((i) => (
            <div key={i} className="flex flex-wrap items-end gap-4">
              <div className="min-w-56 flex-1">
                <Field label={`Nomor ${i + 1}`} name={`phone_${i}`} type="tel" required={i === 0} hint={i === 0 ? 'Contoh: 0812 3456 7890' : undefined} />
              </div>
              <label className="flex min-h-11 items-center gap-3">
                <input type="checkbox" name={`consent_${i}`} className="size-5" />
                <span>Orangnya setuju dihubungi di nomor {i + 1}</span>
              </label>
            </div>
          ))}
        </fieldset>
        <Field label="Kota" name="city" required maxLength={80} />
        <Field label="Provinsi" name="province" maxLength={80} />
        <Field label="Pekerjaan" name="occupation" maxLength={80} />
        <Pick label="Kisaran modal" name="capitalRange" options={CAPITAL} defaultValue="UNKNOWN" />
        <Pick label="Kepemilikan lokasi" name="locationOwnership" options={OWNERSHIP} defaultValue="UNKNOWN" />
        <Field label="Paket yang diminati" name="packageInterest" maxLength={60} />
        <Pick label="Rencana mulai" name="startPlan" options={START_PLAN} defaultValue="UNDECIDED" />
        <Pick label="Sumber info" name="source" options={SOURCE} defaultValue="OTHER" />
        <Pick label="PIC" name="pic" options={picOptions(people, session.sub)} defaultValue={session.sub} />
        <div>
          <Submit>Simpan calon mitra</Submit>
        </div>
      </Act>
    </CrmFrame>
  );
}
