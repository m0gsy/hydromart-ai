// AI-15 (PR-S2): the preview of one version of a page, for the staff only. The session is checked here (the site code
// under src/site has no session), then the version is rendered by the site's own renderer, so what Marketing sees is
// what the public would see. Shown in an iframe of the editor on the same origin.
import { teamAccess } from '@/lib/agents/access';
import { requireSession } from '@/lib/auth/session';
import { mayDecideClaim, mayWriteClaim } from '@/lib/claims/rules';
import { prisma } from '@/lib/db';
import { isUuid } from '@/lib/read/format';
import { parseBlocks } from '@/site/blocks';
import { previewResponse } from '@/site/respond';

export const dynamic = 'force-dynamic';

const plain = (status: number, text: string) => new Response(text, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "frame-ancestors 'self'" } });

export async function GET(req: Request, ctx: { params: Promise<{ slug: string }> }) {
  const { slug } = await ctx.params;
  const versi = new URL(req.url).searchParams.get('versi') ?? '';
  const session = await requireSession(`/kelola-situs/${slug}`);
  const access = await teamAccess(session.token);
  // Unapproved text is for the people who write or decide it, not for every reader of the Tim AI screens.
  if (access.kind !== 'ok' || !(mayWriteClaim(access) || mayDecideClaim(access))) return plain(403, 'Forbidden');
  if (!isUuid(versi)) return plain(404, 'Not Found');
  const v = await prisma.sitePageVersion.findFirst({ where: { id: versi, page: { slug } } });
  if (!v) return plain(404, 'Not Found');
  const parsed = parseBlocks(v.blocks);
  return previewResponse(req, parsed.ok ? { slug, title: v.title, metaTitle: v.metaTitle, metaDescription: v.metaDescription, blocks: parsed.blocks } : null);
}
