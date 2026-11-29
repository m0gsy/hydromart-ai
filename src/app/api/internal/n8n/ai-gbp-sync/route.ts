import { prisma } from '@/lib/db';
import { createGbpClient } from '@/lib/gbp/client';
import { gbpConfig } from '@/lib/gbp/config';
import { ctaUrl } from '@/lib/gbp/publish';
import { syncPosts } from '@/lib/gbp/sync';
import { createTokenSource } from '@/lib/gbp/token';
import { isSwitchedOff } from '@/lib/llm-guard';
import { json, readN8nCall } from '@/lib/n8n-route';
import { wibDate } from '@/lib/read/format';

export const dynamic = 'force-dynamic';

const HALF_HOUR = 30 * 60_000;
/** `ai-gbp-sync:<WIB date>T<HH>:<00|30>` for the half hour an instant falls in. */
const slot = (at: number): string => {
  const half = Math.floor(at / HALF_HOUR) * HALF_HOUR;
  return `ai-gbp-sync:${wibDate(half)}T${new Date(half + 7 * 3_600_000).toISOString().slice(11, 16)}`;
};

/**
 * AI-20: n8n's half-hourly job for Google Business. Body `{eventId: "ai-gbp-sync:<WIB date>T<HH>:<00|30>"}` (this
 * half hour or the one before). Blank GBP_ENABLED answers 200 `{off: true}` (the workflow runs
 * every 30 min from the first deploy: a 404 would ring the failure alarm until Google is set up); missing keys 503 with the key NAMES; paused
 * (gbp_state, starts true) or the Reputasi kill switch answers `skipped`. Today: posts. Answers counts only.
 */
export async function POST(request: Request) {
  const cfg = gbpConfig();
  const call = await readN8nCall(request);
  if (call instanceof Response) return call;
  if (!cfg.enabled) return json(200, { off: true });
  if (!cfg.ready) return json(503, { missing: cfg.missing });
  const now = new Date();
  if (call.body.eventId !== slot(now.getTime()) && call.body.eventId !== slot(now.getTime() - HALF_HOUR)) return json(400);
  try {
    if (await isSwitchedOff(prisma, 'agent:reputasi')) return json(200, { skipped: 'stopped' });
    const state = await prisma.gbpState.findUnique({ where: { id: 1 } });
    if (state?.paused ?? true) return json(200, { skipped: 'paused' });
    const client = createGbpClient({ tokens: createTokenSource(cfg), accountId: cfg.accountId });
    const { lastError, ...posts } = await syncPosts(prisma, client, { today: wibDate(now), ctaUrl: ctaUrl(), now, go: async () => !(await isSwitchedOff(prisma, 'agent:reputasi')) && (await prisma.gbpState.findUnique({ where: { id: 1 } }))?.paused === false });
    // PR-20c: fetch reviews, draft replies and post the approved ones here, with their own counts.
    await prisma.gbpState.updateMany({ where: { id: 1 }, data: { lastSyncOkAt: now, lastError } });
    return json(200, { posts });
  } catch (error) {
    console.error(`ai gbp sync: ${(error as Error).name}`);
    return json(503);
  }
}
