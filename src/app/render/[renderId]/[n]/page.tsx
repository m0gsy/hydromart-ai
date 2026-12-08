// AI-18d: one frame of a render as the render worker shoots it (plan section 2.2): frame n of the render's own snapshot at the
// full size of its aspect, at `t` ms of its motion, without the paper when a depot clip plays behind it (clip=1). No session:
// the page answers only to the render's token, only while that render runs, and Caddy answers 404 for /render on the public
// sites, so only the worker on the private network reaches it. Anything else is 404. Tahap 1: the worker loads it once per
// frame and moves its time and the word lit through window.__hmSeek (stage.tsx).
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { MOTION_END } from '@/components/video';
import { prisma } from '@/lib/db';
import { renderEnabled } from '@/lib/video/config';
import { renderPageFrame, SIZES } from '@/lib/video/render';

import { RenderStage } from './stage';

export const dynamic = 'force-dynamic';
// The token is in the address: no request of this page passes it on.
export const metadata: Metadata = { title: 'Render', referrer: 'no-referrer' };

type Props = { params: Promise<{ renderId: string; n: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

/** `t` in ms (none: every motion ended) and `clip` 0 or 1 (none: 0); anything else is null. */
function readQuery(q: Record<string, string | string[] | undefined>): { k: string; t: number; clip: boolean } | null {
  const t = q.t === undefined ? MOTION_END : typeof q.t === 'string' && /^(?:0|[1-9][0-9]{0,4})$/.test(q.t) ? Number(q.t) : null;
  const clip = q.clip === undefined || q.clip === '0' ? false : q.clip === '1' ? true : null;
  if (t === null || clip === null || typeof q.k !== 'string') return null;
  return { k: q.k, t, clip };
}

export default async function RenderFramePage({ params, searchParams }: Props) {
  if (!renderEnabled()) notFound();
  const [{ renderId, n }, q] = await Promise.all([params, searchParams]);
  const query = readQuery(q);
  if (!query) notFound();
  const shot = await renderPageFrame(prisma, renderId, n, query.k);
  if (!shot) notFound();
  const { width, height } = SIZES[shot.frame.aspect];
  return (
    <main style={{ width, height }} className="overflow-hidden">
      {/* The worker shoots a clip frame without a background, so the page's own must go too. */}
      {query.clip ? <style>{'html,body{background:transparent}'}</style> : null}
      <RenderStage frame={shot.frame} stpw={shot.stpw} t={query.t} opening={shot.opening} transparent={query.clip} />
    </main>
  );
}
