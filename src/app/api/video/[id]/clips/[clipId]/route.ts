// AI-18b: one clip of a video post.
// PUT ?offset=N: the next chunk of an upload (1 byte to 8 MiB; the writer who started it, from the page's own origin).
// GET: the clip itself for the player beside the frame, with byte ranges (anyone who may open /video/<post>).
import { stat } from 'node:fs/promises';

import { prisma } from '@/lib/db';
import { readBody } from '@/lib/http-body';
import { appendChunk, CLIP_ERROR } from '@/lib/video/clips';
import { CHUNK_BYTES } from '@/lib/video/clip-rules';
import { absPath, fileResponse, relPath } from '@/lib/video/files';
import { reply, videoCaller } from '@/lib/video/http';

export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type Ctx = { params: Promise<{ id: string; clipId: string }> };

export async function PUT(req: Request, ctx: Ctx): Promise<Response> {
  const { id, clipId } = await ctx.params;
  const caller = await videoCaller(req, `/video/${UUID.test(id) ? id : ''}`, 'write');
  if (caller instanceof Response) return caller;
  const chunk = await readBody(req, CHUNK_BYTES);
  if (!chunk) return reply(413, { code: 'BAD_CHUNK', message: CLIP_ERROR.BAD_CHUNK });
  if (chunk.byteLength === 0) return reply(400, { code: 'BAD_CHUNK', message: CLIP_ERROR.BAD_CHUNK });
  const r = await appendChunk(prisma, { sub: caller.session.sub, role: caller.access.role }, id, clipId, new URL(req.url).searchParams.get('offset'), chunk);
  if (r.ok) return reply(200, { status: r.status, bytes: r.bytes });
  return reply(r.status, { code: r.code, message: CLIP_ERROR[r.code], ...(r.bytes === undefined ? {} : { bytes: r.bytes }) });
}

export async function GET(req: Request, ctx: Ctx): Promise<Response> {
  const { id, clipId } = await ctx.params;
  const caller = await videoCaller(req, `/video/${UUID.test(id) ? id : ''}`, 'read');
  if (caller instanceof Response) return caller;
  const gone = reply(404, { code: 'NOT_FOUND', message: CLIP_ERROR.NOT_FOUND });
  if (!UUID.test(id) || !UUID.test(clipId)) return gone;
  const clip = await prisma.videoClip.findFirst({ where: { id: clipId, contentId: id, status: 'READY', purgedAt: null, content: { format: 'VIDEO' } }, select: { ext: true } });
  if (!clip) return gone;
  const abs = absPath(relPath(id.toLowerCase(), 'clips', clipId.toLowerCase(), clip.ext as 'mp4' | 'mov'));
  const size = await stat(abs).then((s) => (s.isFile() ? s.size : null), () => null);
  if (size === null) return gone;
  return fileResponse(abs, size, clip.ext === 'mov' ? 'video/quicktime' : 'video/mp4', req.headers.get('range'), { 'content-disposition': 'inline' });
}
