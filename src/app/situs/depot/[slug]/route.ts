import { depotResponse } from '@/site/respond';

export const dynamic = 'force-dynamic';

/** /situs/depot/<slug>: the page of one depot (src/site/depots.ts). */
export async function GET(req: Request, ctx: { params: Promise<{ slug: string }> }) {
  return depotResponse(req, (await ctx.params).slug);
}
