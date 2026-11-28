import { scriptResponse } from '@/site/respond';

export const dynamic = 'force-dynamic';

/** /situs/skrip/<hash>.js: the one script of the site (src/site/script.ts). */
export async function GET(_req: Request, ctx: { params: Promise<{ file: string }> }) {
  return scriptResponse((await ctx.params).file);
}
