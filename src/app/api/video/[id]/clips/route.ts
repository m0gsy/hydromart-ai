// AI-18b: POST /api/video/<post>/clips {name, size, type, attest: true}: starts a chunked upload of one depot clip and answers
// its id. The chunks follow with PUT /api/video/<post>/clips/<clip>?offset=N (src/lib/video/clips.ts).
import { prisma } from '@/lib/db';
import { readBody } from '@/lib/http-body';
import { beginClip, CLIP_ERROR } from '@/lib/video/clips';
import { reply, videoCaller } from '@/lib/video/http';

export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  const { id } = await ctx.params;
  const caller = await videoCaller(req, `/video/${UUID.test(id) ? id : ''}`, 'write');
  if (caller instanceof Response) return caller;
  const raw = await readBody(req, 4096);
  let input: Record<string, unknown> = {};
  try {
    const v: unknown = raw ? JSON.parse(raw.toString('utf8')) : null;
    if (v && typeof v === 'object' && !Array.isArray(v)) input = v as Record<string, unknown>;
  } catch {
    // an unreadable body is refused below, by its missing fields
  }
  const r = await beginClip(prisma, { sub: caller.session.sub, role: caller.access.role }, id, input);
  return r.ok ? reply(201, { id: r.id }) : reply(r.status, { code: r.code, message: CLIP_ERROR[r.code] });
}
