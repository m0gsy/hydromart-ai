// AI-30c D2: GET /iklan/<campaign>/paket : the export pack (xlsx) of the APPROVED and LIVE variants of one campaign.
// aiTeamRead; 404 while ADS_ENABLED is blank. Nothing is sent anywhere: the person types it into Meta by hand.
import { teamAccess } from '@/lib/agents/access';
import { buildPackWorkbook } from '@/lib/ads/pack';
import { adsOn, gateLegalOpen, gateMetaOpen } from '@/lib/ads/rules';
import { requireSession } from '@/lib/auth/session';
import { prisma } from '@/lib/db';
import { isUuid, wibDate } from '@/lib/read/format';
import { waConfig } from '@/lib/wa/config';

export const dynamic = 'force-dynamic';

const plain = (body: string, status: number) => new Response(body, { status, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } });

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  if (!adsOn()) return plain('Tidak ditemukan.', 404);
  const { id } = await ctx.params;
  const session = await requireSession(`/iklan/${isUuid(id) ? id : ''}/paket`);
  const access = await teamAccess(session.token);
  if (access.kind === 'unavailable') return plain('Akses tidak bisa dibaca sekarang. Coba lagi.', 503);
  if (access.kind !== 'ok' || !access.read) return plain('Peran Anda tidak boleh mengunduh paket iklan.', 403);
  const campaign = isUuid(id) ? await prisma.adCampaign.findUnique({ where: { id } }) : null;
  if (!campaign) return plain('Kampanye tidak ditemukan.', 404);
  const variants = await prisma.adVariant.findMany({ where: { campaignId: id, status: { in: ['APPROVED', 'LIVE'] } }, orderBy: { createdAt: 'asc' }, include: { claims: { include: { claim: true } } } });
  if (variants.length === 0) return plain('Belum ada variasi yang disetujui.', 404);
  const now = new Date();
  const g = await prisma.adGate.findUnique({ where: { id: 1 }, include: { legalReview: { select: { validUntil: true } } } });
  const wa = waConfig(process.env, 'SALES');
  const wb = await buildPackWorkbook({
    campaign,
    variants,
    base: (process.env.AI_WEB_URL ?? '').replace(/\/+$/, ''),
    waNumber: wa.ready && wa.publicE164 ? wa.publicE164.replace(/[^0-9]/g, '') : null,
    gate: { legal: !!g && gateLegalOpen(g, g.legalReview?.validUntil ?? null, wibDate(now)), meta: !!g && gateMetaOpen(g) },
    now,
  });
  const bytes = new Uint8Array(await wb.xlsx.writeBuffer());
  return new Response(bytes, {
    status: 200,
    headers: {
      'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'content-disposition': `attachment; filename="paket-iklan-${campaign.code.replace(/[^A-Za-z0-9_-]/g, '-')}.xlsx"`,
      'cache-control': 'no-store',
    },
  });
}
