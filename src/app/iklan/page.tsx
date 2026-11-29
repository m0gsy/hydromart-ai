import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { Chip, Note } from '@/components/data-state';
import { Link } from '@/components/ui';
import { adsOn } from '@/lib/ads/rules';
import { mayWriteClaim } from '@/lib/claims/rules';
import { ATTR_DONE, ATTR_ERROR, CAMPAIGN_STATUS, OBJECTIVE } from '@/lib/attribution/labels';
import { attributionOn } from '@/lib/attribution/rules';
import { crmAccess } from '@/lib/crm/access';
import { prisma } from '@/lib/db';
import { withLegalEntities } from '@/lib/legal-entity-scope';
import { addDays, wibDate } from '@/lib/read/format';

import { one } from '../calon-mitra/ui';
import { Notice } from '../klaim/ui';
import { gate, openTeam, TimFrame } from '../tim-ai/ui';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Iklan' };

/** AI-17a: the ad campaign registry. A campaign's code is what Meta's campaign name and `?src=` must carry. Nothing here publishes or pays. Off until ATTRIBUTION_ENABLED. */
export default async function IklanPage({ searchParams }: { searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  if (!attributionOn()) notFound();
  const q = (await searchParams) ?? {};
  const { session, access } = await openTeam('/iklan');
  const stop = gate(access);
  if (stop || access.kind !== 'ok') {
    return (
      <TimFrame section="Iklan">
        <div className="mt-4">{stop}</div>
      </TimFrame>
    );
  }
  const campaigns = await prisma.adCampaign.findMany({ orderBy: { createdAt: 'desc' }, take: 200 });
  // AI-30c: a LIVE ad that cites a claim since withdrawn or run out: "Hentikan iklan ini di Meta", computed on read (the code never stops an ad).
  const today = wibDate(Date.now());
  const stops = adsOn()
    ? (await prisma.adVariant.findMany({ where: { status: 'LIVE' }, include: { claims: { include: { claim: { select: { status: true, validTo: true } } } } }, take: 200 })).filter((v) =>
        v.claims.some(({ claim: c }) => c.status !== 'APPROVED' || (c.validTo !== null && c.validTo < today)),
      )
    : [];
  // "Biaya bulan lalu belum diisi": computed on read, only for someone whose CRM access names the entity the cost belongs to.
  const crm = await crmAccess(session.token);
  const last = addDays(`${wibDate(Date.now()).slice(0, 8)}01`, -1).slice(0, 7);
  const filled =
    crm.kind === 'full'
      ? new Set((await withLegalEntities(prisma, crm.legalEntities.map((e) => e.id), (tx) => tx.adSpend.findMany({ where: { month: last }, select: { campaignId: true } }))).map((s) => s.campaignId))
      : null;
  return (
    <TimFrame section="Iklan">
      <h1 className="type-display mt-4">Iklan</h1>
      <p className="mt-2 text-text-2">
        Daftar kampanye iklan. Nama kampanye di Meta harus sama dengan kodenya; kode yang sama dipakai di tautan formulir (?src=) dan baris Kode di WhatsApp. Halaman ini tidak menayangkan atau membayar apa pun.
      </p>
      <Notice e={one(q.e)} ok={one(q.ok)} errors={ATTR_ERROR} done={ATTR_DONE} />
      {adsOn() ? (
        <p className="mt-2">
          <Link variant="action" href="/iklan/gerbang">
            Gerbang iklan
          </Link>
        </p>
      ) : null}
      {stops.map((v) => (
        <p key={v.id} role="alert" className="mt-4 rounded-hm border border-attention-fill bg-attention-bg p-3 text-attention-text">
          Hentikan iklan ini di Meta:{' '}
          <Link variant="action" href={`/iklan/${v.campaignId}/varian/${v.id}`}>
            {v.headline}
          </Link>{' '}
          (klaim yang dikutipnya sudah ditarik atau habis masa berlakunya).
        </p>
      ))}
      {mayWriteClaim(access) ? (
        <div className="mt-4">
          <Link variant="action" arrow href="/iklan/baru">
            Kampanye baru
          </Link>
        </div>
      ) : null}
      {campaigns.length === 0 ? (
        <div className="mt-4">
          <Note title="Belum ada kampanye">Daftarkan kampanye sebelum iklannya berjalan, supaya calon mitra yang masuk langsung terhitung.</Note>
        </div>
      ) : (
        <ul className="mt-4 divide-y divide-rule border-y border-rule">
          {campaigns.map((c) => (
            <li key={c.id} className="flex flex-col gap-1 p-3">
              <Link variant="action" href={`/iklan/${c.id}`}>
                {c.name}
              </Link>
              <p className="type-caption text-text-2">
                <code>{c.code}</code> · {OBJECTIVE[c.objective]} · {CAMPAIGN_STATUS[c.status]}
              </p>
              {filled && c.status !== 'PLANNED' && !filled.has(c.id) ? (
                <div>
                  <Chip kind="attention">Biaya bulan lalu belum diisi</Chip>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </TimFrame>
  );
}
