import { fontResponse } from '@/site/respond';

export const dynamic = 'force-dynamic';

/** /situs/font/<hash>.woff2: the site font (src/site/assets.ts). */
export async function GET(_req: Request, ctx: { params: Promise<{ file: string }> }) {
  return fontResponse((await ctx.params).file);
}
