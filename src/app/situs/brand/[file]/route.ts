import { pictureResponse } from '@/site/respond';

export const dynamic = 'force-dynamic';

/** /situs/brand/<name>: the logo of the header and the photos (src/site/assets.ts). */
export async function GET(_req: Request, ctx: { params: Promise<{ file: string }> }) {
  return pictureResponse((await ctx.params).file);
}
