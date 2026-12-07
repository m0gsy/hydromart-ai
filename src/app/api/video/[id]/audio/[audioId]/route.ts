// AI-18c: a kept narration of a video post for the player under "Narasi", with byte ranges (anyone who may open /video/<post>).
import { stat } from 'node:fs/promises';

import { prisma } from '@/lib/db';
import { absPath, fileResponse, relPath } from '@/lib/video/files';
import { reply, videoCaller } from '@/lib/video/http';

export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type Ctx = { params: Promise<{ id: string; audioId: string }> };

export async function GET(req: Request, ctx: Ctx): Promise<Response> {
  const { id, audioId } = await ctx.params;
  const caller = await videoCaller(req, `/video/${UUID.test(id) ? id : ''}`, 'read');
  if (caller instanceof Response) return caller;
  const gone = reply(404, { code: 'NOT_FOUND', message: 'Narasi tidak ditemukan.' });
  if (!UUID.test(id) || !UUID.test(audioId)) return gone;
  const row = await prisma.videoAudio.findFirst({ where: { id: audioId, contentId: id, purgedAt: null, content: { format: 'VIDEO' } }, select: { id: true } });
  if (!row) return gone;
  const abs = absPath(relPath(id.toLowerCase(), 'audio', audioId.toLowerCase(), 'mp3'));
  const size = await stat(abs).then((s) => (s.isFile() ? s.size : null), () => null);
  if (size === null) return gone;
  return fileResponse(abs, size, 'audio/mpeg', req.headers.get('range'), { 'content-disposition': 'inline' });
}
