import { sendAlarm } from '@/lib/alarm';
import { prisma } from '@/lib/db';
import { docsConfig } from '@/lib/docs/config';
import { quotePage, withdrawnPage, type QuoteView } from '@/lib/docs/page';
import { openQuote } from '@/lib/docs/public';
import { gone, html, tooManyOpens } from '@/lib/docs/respond';
import type { SnapshotItem } from '@/lib/docs/rules';
import { AlarmThrottle } from '@/lib/n8n-failure';
import { wibDate } from '@/lib/read/format';

export const dynamic = 'force-dynamic';

const alarms = new AlarmThrottle(60 * 60_000);

/**
 * AI-24b: the public page of a quote. GET only (a HEAD or a prefetch changes nothing; the open is counted here, on the
 * page a person reads). Renders the frozen snapshot, never the live claims. Off, unknown, expired, revoked and locked
 * all answer the same 404 page.
 */
export async function GET(req: Request, ctx: { params: Promise<{ token: string }> }) {
  if (!docsConfig().links) return gone();
  if (tooManyOpens(req.headers)) return new Response('Too Many Requests', { status: 429, headers: { 'Retry-After': '3600', 'Cache-Control': 'no-store' } });
  const { token } = await ctx.params;
  // ?s= is the receipt form's redirect back: it shows a message and skips the open count (see openQuote).
  const flash = new URL(req.url).searchParams.get('s');
  try {
    const r = await openQuote(prisma, token, new Date(), flash === null);
    if (r.kind === 'GONE') return gone();
    if (r.kind === 'WITHDRAWN') {
      if (r.justNow && alarms.admit('quote-withdrawn') !== null) await sendAlarm('a quote was withdrawn on open because a claim it cites is withdrawn or lost its legal clearance').catch(() => undefined);
      return html(200, withdrawnPage());
    }
    const q = r.quote;
    const view: QuoteView = {
      token,
      kind: q.kind,
      items: q.snapshot as unknown as SnapshotItem[],
      prospectusLabel: q.prospectusVersionLabel,
      sha: q.snapshotSha256,
      note: q.note,
      earliestSignOn: q.earliestSignOn,
      validUntil: q.validUntil,
      accepted: q.acceptedAt && q.acceptedName ? { name: q.acceptedName, on: wibDate(q.acceptedAt) } : null,
      flash,
    };
    return html(200, quotePage(view));
  } catch (error) {
    console.error('doc link: not shown', (error as Error)?.name);
    return new Response('Service Unavailable', { status: 503, headers: { 'Cache-Control': 'no-store', 'Retry-After': '60' } });
  }
}
