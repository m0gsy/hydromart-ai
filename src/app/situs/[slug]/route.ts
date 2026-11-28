import { pageResponse } from '@/site/respond';

export const dynamic = 'force-dynamic';

export async function GET(req: Request, ctx: { params: Promise<{ slug: string }> }) {
  return pageResponse(req, (await ctx.params).slug);
}
