import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { DenseTable } from '@/components/cards';
import { Link } from '@/components/ui';
import { WEEKLY_VARIANTS } from '@/lib/ads/agent';
import { AD_STATUS } from '@/lib/ads/labels';
import { adsOn } from '@/lib/ads/rules';
import { mayWriteClaim } from '@/lib/claims/rules';
import { ATTR_DONE, ATTR_ERROR, CAMPAIGN_STATUS, OBJECTIVE } from '@/lib/attribution/labels';
import { monthChoices, money } from '@/lib/attribution/format';
import { attributionOn } from '@/lib/attribution/rules';
import { crmAccess } from '@/lib/crm/access';
import { prisma } from '@/lib/db';
import { withLegalEntities } from '@/lib/legal-entity-scope';
import { isUuid, monthLabel } from '@/lib/read/format';

import { Act, Field, Pick, one, Submit } from '../../calon-mitra/ui';
import { Notice } from '../../klaim/ui';
import { gate, openTeam, TimFrame } from '../../tim-ai/ui';
import { saveSpendAction, setCampaignStatusAction } from '../actions';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Kampanye iklan' };

/** AI-17a: one campaign: its code and plan, its status, and the monthly cost typed by hand (the only writer until an ads adapter exists). */
export default async function KampanyePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  if (!attributionOn()) notFound();
  const { id } = await params;
  const q = (await searchParams) ?? {};
  const { session, access } = await openTeam(`/iklan/${id}`);
  const stop = gate(access);
  if (stop || access.kind !== 'ok') {
    return (
      <TimFrame section="Iklan">
        <div className="mt-4">{stop}</div>
      </TimFrame>
    );
  }
  const campaign = isUuid(id) ? await prisma.adCampaign.findUnique({ where: { id } }) : null;
  if (!campaign) notFound();
  const crm = await crmAccess(session.token);
  const spend =
    crm.kind === 'full' || crm.kind === 'aggregate'
      ? await withLegalEntities(prisma, crm.legalEntities.map((e) => e.id), (tx) => tx.adSpend.findMany({ where: { campaignId: id }, orderBy: { month: 'desc' }, take: 24 }))
      : [];
  const variants = adsOn() ? await prisma.adVariant.findMany({ where: { campaignId: id }, orderBy: { createdAt: 'desc' }, take: 50 }) : null;
  const base = (process.env.AI_WEB_URL ?? '').replace(/\/+$/, '');
  return (
    <TimFrame section="Iklan">
      <h1 className="type-display mt-4">{campaign.name}</h1>
      <Notice e={one(q.e)} ok={one(q.ok)} errors={ATTR_ERROR} done={ATTR_DONE} />
      <p className="mt-2 text-text-2">
        Kode: <code>{campaign.code}</code> · {OBJECTIVE[campaign.objective]} · {CAMPAIGN_STATUS[campaign.status]}
        {campaign.plannedStart ? ` · ${campaign.plannedStart}${campaign.plannedEnd ? ` sampai ${campaign.plannedEnd}` : ''}` : ''}
        {campaign.budgetIdrPlanned !== null ? ` · rencana anggaran ${money(campaign.budgetIdrPlanned)}` : ''}
      </p>
      {base ? (
        <p className="type-caption mt-2 text-text-2">
          Tautan formulir: <code>{base}/daftar-mitra?src={campaign.code}</code>
        </p>
      ) : null}
      {campaign.note ? <p className="mt-2">{campaign.note}</p> : null}
      <p className="mt-2">
        <Link variant="action" href="/wilayah">
          Wilayah sasaran: lihat peta peluang
        </Link>
      </p>
      {mayWriteClaim(access) ? (
        <Act action={setCampaignStatusAction} hidden={{ id }} className="mt-4 flex max-w-xl flex-wrap items-end gap-4">
          <Pick label="Status" name="status" options={CAMPAIGN_STATUS} defaultValue={campaign.status} />
          <Submit tone="secondary">Simpan status</Submit>
        </Act>
      ) : null}

      {variants ? (
        <>
          <h2 className="type-h2 mt-8 border-t border-ink pt-4">Variasi iklan</h2>
          <p className="mt-2 text-text-2">
            Teks iklan yang ditulis dan disetujui di sini, lalu dipasang sendiri di Meta.{' '}
            <Link variant="action" href="/iklan/gerbang">
              Gerbang iklan
            </Link>
          </p>
          <p className="mt-2 text-text-2">
            Setiap Senin agen Iklan menulis {WEEKLY_VARIANTS} variasi baru untuk tiap kampanye yang berjalan dan sudah punya variasi, meniru variasi terbaru, lalu mengajukan yang lolos pemeriksaan.
          </p>
          {mayWriteClaim(access) ? (
            <p className="mt-2 flex flex-wrap gap-4">
              <Link variant="action" arrow href={`/iklan/${id}/varian/agen`}>
                Buat variasi
              </Link>
              <Link variant="action" arrow href={`/iklan/${id}/varian/baru`}>
                Tulis variasi sendiri
              </Link>
            </p>
          ) : null}
          <p className="mt-2">
            <Link variant="action" href={`/iklan/${id}/paket`}>
              Unduh paket iklan (variasi yang disetujui)
            </Link>
          </p>
          {variants.length === 0 ? <p className="mt-2">Belum ada variasi.</p> : null}
          <ul className="mt-2 divide-y divide-rule border-y border-rule">
            {variants.map((v) => (
              <li key={v.id} className="flex flex-col gap-1 p-3">
                <Link variant="action" href={`/iklan/${id}/varian/${v.id}`}>
                  {v.headline}
                </Link>
                <p className="type-caption text-text-2">
                  <code>{v.code}</code> · {AD_STATUS[v.status]} · rencana {v.planStart} sampai {v.planEnd}
                </p>
              </li>
            ))}
          </ul>
        </>
      ) : null}

      <h2 className="type-h2 mt-8 border-t border-ink pt-4">Biaya iklan per bulan</h2>
      {crm.kind === 'full' ? (
        <Act action={saveSpendAction} hidden={{ id }} className="mt-3 flex max-w-xl flex-wrap items-end gap-4">
          {crm.legalEntities.length > 1 ? <Pick label="Badan hukum" name="be" options={Object.fromEntries(crm.legalEntities.map((e) => [e.id, e.name]))} /> : null}
          <Pick label="Bulan" name="bulan" options={Object.fromEntries(monthChoices(Date.now()).map((m) => [m, monthLabel(`${m}-01`)]))} />
          <Field label="Biaya, rupiah penuh" name="jumlah" type="number" required min={0} max={2000000000} />
          <Field label="Catatan (opsional)" name="catatan" maxLength={200} />
          <Submit>Simpan biaya</Submit>
        </Act>
      ) : (
        <p className="mt-2 text-text-2">Biaya diisi oleh Marketing (peran dengan akses CRM calon mitra).</p>
      )}
      {spend.length > 0 ? (
        <div className="mt-4">
          <DenseTable
            columns={[{ key: 'bulan', label: 'Bulan' }, { key: 'biaya', label: 'Biaya', numeric: true }, { key: 'oleh', label: 'Sumber' }]}
            rows={spend.map((s) => ({ id: s.id, cells: { bulan: monthLabel(`${s.month}-01`), biaya: money(s.amountIdr), oleh: s.source === 'MANUAL' ? 'Diisi tangan' : 'Meta' } }))}
          />
        </div>
      ) : null}
    </TimFrame>
  );
}
