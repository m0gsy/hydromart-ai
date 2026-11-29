import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { Note } from '@/components/data-state';
import { AD_DONE, AD_ERROR } from '@/lib/ads/labels';
import { adsOn } from '@/lib/ads/rules';
import { mayWriteClaim } from '@/lib/claims/rules';
import { prisma } from '@/lib/db';
import { isUuid, wibDate } from '@/lib/read/format';

import { Act, one, Submit } from '../../../../calon-mitra/ui';
import { Notice } from '../../../../klaim/ui';
import { gate, openTeam, TimFrame } from '../../../../tim-ai/ui';
import { createVariantAction } from '../../../varian-actions';
import { VariantFields } from '../../../varian-ui';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Variasi iklan baru' };

/** AI-30c: write a new ad variant by hand. Off until ADS_ENABLED. */
export default async function VariasiBaruPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  if (!adsOn()) notFound();
  const { id } = await params;
  const q = (await searchParams) ?? {};
  const { access } = await openTeam(`/iklan/${isUuid(id) ? id : ''}/varian/baru`);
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
          <Note title="Peran Anda hanya boleh membaca">Variasi iklan ditulis oleh Marketing atau pengelola Tim AI.</Note>
        </div>
      </TimFrame>
    );
  }
  const today = wibDate(Date.now());
  const claims = await prisma.claim.findMany({ where: { status: 'APPROVED', OR: [{ validTo: null }, { validTo: { gte: today } }] }, orderBy: { createdAt: 'desc' }, take: 200 });
  return (
    <TimFrame section="Iklan">
      <h1 className="type-display mt-4">Variasi iklan baru</h1>
      <p className="mt-2 text-text-2">Kampanye: {campaign.name}</p>
      <Notice e={one(q.e)} ok={one(q.ok)} errors={AD_ERROR} done={AD_DONE} />
      <Act action={createVariantAction} hidden={{ kampanye: campaign.id }}>
        <VariantFields claims={claims} />
        <div>
          <Submit>Simpan draf</Submit>
        </div>
      </Act>
    </TimFrame>
  );
}
