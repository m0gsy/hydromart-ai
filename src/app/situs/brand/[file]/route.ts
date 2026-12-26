import { brandResponse } from '@/site/respond';

export const dynamic = 'force-dynamic';

/** /situs/brand/<name>: the logo of the header, the photos, the clips and the proposal (src/site/assets.ts). */
export async function GET(req: Request, ctx: { params: Promise<{ file: string }> }) {
  return brandResponse((await ctx.params).file, req.headers.get('range'));
}
