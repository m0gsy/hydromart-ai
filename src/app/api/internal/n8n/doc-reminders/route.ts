import { prisma } from '@/lib/db';
import { runPartnerReminders } from '@/lib/docs/partner-reminders';
import { runInvoiceReminders } from '@/lib/docs/reminders';
import { n8nConfig } from '@/lib/events/config';
import { readBody } from '@/lib/http-body';
import { bearerMatches } from '@/lib/n8n-failure';
import { wibDate } from '@/lib/read/format';
import { waConfig } from '@/lib/wa/config';

export const dynamic = 'force-dynamic';

const json = (status: number, body?: unknown) => (body === undefined ? new Response(null, { status }) : Response.json(body, { status }));

/**
 * AI-25c: n8n's 08.05 WIB schedule (Monday to Saturday) asks the AI web to send the invoice reminders that are due today. n8n carries
 * no number: the AI web plans, sends (number 3, through the one gate) and answers COUNTS only, never a name, number or invoice. Same
 * guard as sales-weekly: the shared N8N_TOKEN, private network only. Only today's event id is accepted (a retry the same day is safe:
 * every kind is written once). AI-25d adds `partner` (counts of the open HD partner bills, PARTNER_REMINDERS_ENABLED; HD trouble is counted there, never a 503). Off (INVOICE_REMINDERS_ENABLED blank, INVOICES_ENABLED blank or number 3 not ready): 200 `{ off: true }`,
 * nothing planned, nothing written, nothing sent. 503 when the legal entity failed (n8n retries); otherwise 200 with `errors` (invoices
 * that rolled back and are tried again tomorrow), which the workflow alarms on.
 */
export async function POST(request: Request) {
  const n8n = n8nConfig();
  if (!n8n) return json(503);
  if (!bearerMatches(request.headers.get('authorization'), n8n.token)) return json(401);
  const raw = await readBody(request, 4 * 1024);
  if (!raw) return json(413);
  let body: unknown;
  try {
    body = JSON.parse(raw.toString('utf8'));
  } catch {
    return json(400);
  }
  const b = typeof body === 'object' && body !== null && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
  const now = new Date();
  if (b.eventId !== `doc-reminders:${wibDate(now)}`) return json(400);
  try {
    const deps = { db: prisma, cfg: waConfig(process.env, 'SALES'), now: () => now };
    const result = await runInvoiceReminders(deps);
    if (result && result.failed > 0) return json(503);
    // AI-25d: the partner bills of HD, after the invoices. A trouble there (HD down, scope not granted yet) is counted, never a 503 on its own.
    const partner = await runPartnerReminders(deps).catch((error: unknown) => {
      console.error(`partner reminders: ${(error as Error).name}`);
      return { hd: 'UNAVAILABLE', errors: 1 };
    });
    if (!result && !partner) return json(200, { off: true });
    return json(200, { ...(result ?? { off: true }), ...(partner ? { partner } : {}) });
  } catch (error) {
    console.error(`doc reminders: ${(error as Error).name}`);
    return json(503);
  }
}
