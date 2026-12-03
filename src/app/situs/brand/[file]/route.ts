import { logoResponse } from '@/site/respond';

export const dynamic = 'force-dynamic';

/** /situs/brand/<name>.png: the horizontal logo of the header (src/site/assets.ts). */
export async function GET(_req: Request, ctx: { params: Promise<{ file: string }> }) {
  return logoResponse((await ctx.params).file);
}
