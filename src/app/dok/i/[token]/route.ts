import { prisma } from '@/lib/db';
import { docsConfig } from '@/lib/docs/config';
import { invoicePage } from '@/lib/docs/invoice-page';
import { invoiceView, openInvoice } from '@/lib/docs/invoice-public';
import { gone, html, tooManyOpens } from '@/lib/docs/respond';

export const dynamic = 'force-dynamic';

/**
 * AI-25b: the public page of an invoice, same defences as /dok/p: GET only, the strict CSP, never cached, never indexed, the
 * per-address open limit. Needs INVOICES_ENABLED as well as the links. Off, unknown, draft, tampered and revoked all answer the
 * same 404 page. It reads the frozen row; a paid invoice shows as paid, a void one as cancelled.
 */
export async function GET(req: Request, ctx: { params: Promise<{ token: string }> }) {
  if (!docsConfig().links || !docsConfig().invoices) return gone();
  if (tooManyOpens(req.headers)) return new Response('Too Many Requests', { status: 429, headers: { 'Retry-After': '3600', 'Cache-Control': 'no-store' } });
  const { token } = await ctx.params;
  try {
    const inv = await openInvoice(prisma, token);
    return inv ? html(200, invoicePage(invoiceView(inv))) : gone();
  } catch (error) {
    console.error('doc link: invoice not shown', (error as Error)?.name);
    return new Response('Service Unavailable', { status: 503, headers: { 'Cache-Control': 'no-store', 'Retry-After': '60' } });
  }
}
