// AI-18d: a finished video of a post, with byte ranges. Inline for the player (anyone who may open /video/<post>, the
// approver included); with ?download=1 as the file hydromart-<tracking code>-<aspect>.mp4, for a writer once the post is
// APPROVED or TAYANG (the person uploads it to the channel by hand). Only the NEWEST finished video of its aspect (owner,
// 7 Dec: the one "Ajukan" checked): a video a newer one replaced is never played or downloaded, whoever holds its id.
import { stat } from 'node:fs/promises';

import { mayWriteClaim } from '@/lib/claims/rules';
import { prisma } from '@/lib/db';
import { absPath, fileResponse, relPath } from '@/lib/video/files';
import { reply, videoCaller } from '@/lib/video/http';

export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type Ctx = { params: Promise<{ id: string; renderId: string }> };

export async function GET(req: Request, ctx: Ctx): Promise<Response> {
  const { id, renderId } = await ctx.params;
  const caller = await videoCaller(req, `/video/${UUID.test(id) ? id : ''}`, 'read');
  if (caller instanceof Response) return caller;
  const gone = reply(404, { code: 'NOT_FOUND', message: 'Video tidak ditemukan.' });
  if (!UUID.test(id) || !UUID.test(renderId)) return gone;
  const row = await prisma.videoRender.findFirst({
    where: { id: renderId.toLowerCase(), contentId: id.toLowerCase(), status: 'DONE', purgedAt: null, content: { format: 'VIDEO' } },
    select: { aspect: true, content: { select: { status: true, videoAsset: { select: { trackingCode: true } } } } },
  });
  if (!row) return gone;
  const newest = await prisma.videoRender.findFirst({
    where: { contentId: id.toLowerCase(), aspect: row.aspect, status: 'DONE', purgedAt: null },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: { id: true },
  });
  if (newest?.id !== renderId.toLowerCase()) return gone;
  const download = new URL(req.url).searchParams.get('download') === '1';
  if (download && !(mayWriteClaim(caller.access) && (row.content.status === 'APPROVED' || row.content.status === 'TAYANG'))) {
    return reply(403, { code: 'NOT_ALLOWED', message: 'Unduh MP4 hanya untuk penulis, setelah naskah disetujui.' });
  }
  const abs = absPath(relPath(id.toLowerCase(), 'renders', renderId.toLowerCase(), 'mp4'));
  const size = await stat(abs).then((s) => (s.isFile() ? s.size : null), () => null);
  if (size === null) return gone;
  const code = row.content.videoAsset?.trackingCode ?? '';
  const name = `hydromart-${/^[a-z0-9-]{1,20}$/i.test(code) ? code : 'video'}-${row.aspect.toLowerCase()}.mp4`;
  return fileResponse(abs, size, 'video/mp4', req.headers.get('range'), { 'content-disposition': download ? `attachment; filename="${name}"` : 'inline' });
}
