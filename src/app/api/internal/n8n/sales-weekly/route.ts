import { lastWeekStart } from '@/lib/crm/weekly';
import { prisma } from '@/lib/db';
import { n8nConfig } from '@/lib/events/config';
import { readBody } from '@/lib/http-body';
import { bearerMatches } from '@/lib/n8n-failure';
import { addDays } from '@/lib/read/format';
import { runSalesWeekly } from '@/lib/sales-weekly';

export const dynamic = 'force-dynamic';

const json = (status: number, body?: unknown) =>
  body === undefined ? new Response(null, { status }) : Response.json(body, { status });

/**
 * AI-26: n8n's Monday schedule asks for the weekly Sales report. n8n carries no number: the AI web
 * computes each legal entity's report from its own database, stores it (idempotent per legal
 * entity and week) and answers the ids and counts of runs, which n8n hands on to hydromart-digital
 * so it can tell the people who read them. Same guard as /api/internal/n8n/failure: the shared
 * N8N_TOKEN, private network only (the public site refuses /api/internal/*).
 *
 * Only the Monday just ended is accepted (a retry during the same week works). 503 when every legal
 * entity failed, so n8n retries; otherwise 200 with the count of `failed` ones (those made are kept).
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
  const { eventId, weekStart } = b;
  const now = new Date();
  if (
    typeof weekStart !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}$/.test(weekStart) ||
    addDays(weekStart, 0) !== weekStart ||
    weekStart !== lastWeekStart(now) ||
    eventId !== `sales-weekly:${weekStart}`
  ) {
    return json(400);
  }
  try {
    const result = await runSalesWeekly(prisma, weekStart, now);
    // Every entity failed: nothing to hand on, so n8n retries. Some failed: the others are told now
    // (the workflow then alarms on `failed`), and a retry skips what is stored.
    if (result.failed > 0 && result.legalEntityIds.length === 0) return json(503);
    return json(200, { weekStart, legalEntityIds: result.legalEntityIds, made: result.made, skipped: result.skipped, failed: result.failed });
  } catch (error) {
    console.error(`sales weekly: ${(error as Error).name}`);
    return json(503);
  }
}
