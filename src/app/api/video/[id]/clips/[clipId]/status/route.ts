// AI-18b: GET /api/video/<post>/clips/<clip>/status: where an upload stands ({status, bytes}), so a page that was reloaded
// resumes from the last byte the server kept. Only for the writer who started the upload, like its chunks.
import { prisma } from '@/lib/db';
import { clipStatus, CLIP_ERROR } from '@/lib/video/clips';
import { reply, videoCaller } from '@/lib/video/http';

export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(req: Request, ctx: { params: Promise<{ id: string; clipId: string }> }): Promise<Response> {
  const { id, clipId } = await ctx.params;
  const caller = await videoCaller(req, `/video/${UUID.test(id) ? id : ''}`, 'writer');
  if (caller instanceof Response) return caller;
  const r = await clipStatus(prisma, { sub: caller.session.sub, role: caller.access.role }, id, clipId);
  return r.ok ? reply(200, { status: r.status, bytes: r.bytes, declaredBytes: r.declaredBytes }) : reply(r.status, { code: r.code, message: CLIP_ERROR[r.code] });
}
