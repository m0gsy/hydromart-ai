import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { Note } from '@/components/data-state';
import { Link } from '@/components/ui';
import { AD_CTA, AD_DESTINATION, AD_DONE, AD_ERROR } from '@/lib/ads/labels';
import { adsOn } from '@/lib/ads/rules';
import { MAX_AT_ONCE } from '@/lib/ads/agent';
import { mayWriteClaim } from '@/lib/claims/rules';
import { prisma } from '@/lib/db';
import { isUuid, wibDate } from '@/lib/read/format';

import { Act, Field, one, Pick, Submit } from '../../../../calon-mitra/ui';
import { Notice } from '../../../../klaim/ui';
import { gate, openTeam, TimFrame } from '../../../../tim-ai/ui';
import { generateVariantsAction } from '../../../varian-actions';
import { ClaimPicker } from '../../../varian-ui';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Buat variasi iklan' };

/** AI-30c D2: ask the Iklan agent for drafts of one campaign. Off until ADS_ENABLED. */
export default async function VariasiAgenPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  if (!adsOn()) notFound();
  const { id } = await params;
  const q = (await searchParams) ?? {};
  const { access } = await openTeam(`/iklan/${isUuid(id) ? id : ''}/varian/agen`);
  const stop = gate(access);
  if (stop || access.kind !== 'ok') {
    return (
      <TimFrame section="Iklan">
        <div className="mt-4">{stop}</div>
      </TimFrame>
    );
  }
  const campaign = isUuid(id) ? await prisma.adCampaign.findUnique({ where: { id }, select: { id: true, name: true } }) : null;
  if (!campaign) notFound();
  if (!mayWriteClaim(access)) {
    return (
      <TimFrame section="Iklan">
        <div className="mt-4">
          <Note title="Peran Anda hanya boleh membaca">Variasi iklan dibuat oleh Marketing atau pengelola Tim AI.</Note>
        </div>
      </TimFrame>
    );
  }
  const today = wibDate(Date.now());
  const claims = await prisma.claim.findMany({ where: { status: 'APPROVED', OR: [{ validTo: null }, { validTo: { gte: today } }] }, orderBy: { createdAt: 'desc' }, take: 200 });
  return (
    <TimFrame section="Iklan">
      <h1 className="type-display mt-4">Buat variasi iklan</h1>
      <p className="mt-2 text-text-2">Kampanye: {campaign.name}</p>
      <p className="mt-2 text-text-2">
        Agen Iklan menulis draf dari klaim yang Anda pilih. Klaim dimasukkan apa adanya; judul, ajakan dan brief visual dari daftar tetap. Anda membaca, menyunting, lalu mengajukan sendiri.
      </p>
      <Notice e={one(q.e)} ok={one(q.ok)} errors={AD_ERROR} done={AD_DONE} />
      <Act action={generateVariantsAction} hidden={{ kampanye: campaign.id }}>
        <Pick label="Tombol ajakan" name="ajakan" options={AD_CTA} />
        <Pick label="Tujuan" name="tujuan" options={AD_DESTINATION} />
        <Field label="ID formulir Meta (hanya untuk tujuan formulir Meta)" name="formMeta" maxLength={30} hint="Angka 5 sampai 30 digit, harus terdaftar di META_LEADS_FORM_IDS." />
        <Field label="Mulai tayang (rencana)" name="mulai" type="date" required />
        <Field label="Selesai (rencana)" name="selesai" type="date" required />
        <Field label={`Jumlah variasi (1 sampai ${MAX_AT_ONCE}, paling banyak 20 per kampanye)`} name="jumlah" type="number" required min={1} max={MAX_AT_ONCE} defaultValue={3} />
        <ClaimPicker claims={claims} />
        <div>
          <Submit>Buat draf</Submit>
        </div>
      </Act>
      <p className="mt-4">
        <Link variant="action" href={`/iklan/${campaign.id}`}>
          Kembali ke kampanye
        </Link>
      </p>
    </TimFrame>
  );
}
