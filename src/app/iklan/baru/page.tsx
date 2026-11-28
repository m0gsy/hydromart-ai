import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { Note } from '@/components/data-state';
import { mayWriteClaim } from '@/lib/claims/rules';
import { ATTR_DONE, ATTR_ERROR, OBJECTIVE } from '@/lib/attribution/labels';
import { attributionOn } from '@/lib/attribution/rules';

import { Area, Act, Field, Pick, one, Submit } from '../../calon-mitra/ui';
import { Notice } from '../../klaim/ui';
import { gate, openTeam, TimFrame } from '../../tim-ai/ui';
import { createCampaignAction } from '../actions';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Kampanye baru' };

/** AI-17a: register a campaign. The code is the campaign name in Meta and the `?src=` of the links. */
export default async function KampanyeBaruPage({ searchParams }: { searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  if (!attributionOn()) notFound();
  const q = (await searchParams) ?? {};
  const { access } = await openTeam('/iklan/baru');
  const stop = gate(access);
  if (stop || access.kind !== 'ok') {
    return (
      <TimFrame section="Iklan">
        <div className="mt-4">{stop}</div>
      </TimFrame>
    );
  }
  if (!mayWriteClaim(access)) {
    return (
      <TimFrame section="Iklan">
        <div className="mt-4">
          <Note title="Peran Anda hanya boleh membaca">Kampanye didaftarkan oleh Marketing atau pengelola Tim AI.</Note>
        </div>
      </TimFrame>
    );
  }
  return (
    <TimFrame section="Iklan">
      <h1 className="type-display mt-4">Kampanye baru</h1>
      <Notice e={one(q.e)} ok={one(q.ok)} errors={ATTR_ERROR} done={ATTR_DONE} />
      <Act action={createCampaignAction}>
        <Field label="Nama kampanye (paling banyak 80 karakter)" name="nama" required maxLength={80} />
        <Field label="Kode kampanye" name="kode" required maxLength={64} hint="Huruf kecil, angka, titik, garis bawah dan strip. Samakan persis dengan nama kampanye di Meta. Jangan berbentuk ref-, v- atau a- diikuti 6 karakter." />
        <Pick label="Tujuan" name="tujuan" options={OBJECTIVE} />
        <Field label="Mulai (opsional)" name="mulai" type="date" />
        <Field label="Selesai (opsional)" name="selesai" type="date" />
        <Field label="Rencana anggaran, rupiah (opsional)" name="anggaran" type="number" min={0} max={2000000000} hint="Hanya rencana, bukan batas." />
        <Area label="Catatan (paling banyak 300 karakter)" name="catatan" maxLength={300} />
        <div>
          <Submit>Simpan kampanye</Submit>
        </div>
      </Act>
    </TimFrame>
  );
}
