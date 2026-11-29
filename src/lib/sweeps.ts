import type { PrismaClient } from '@/generated/prisma/client';
import { n8nConfig, type N8nConfig } from '@/lib/events/config';
import { purgeExpired } from '@/lib/crm/purge';
import { sendAlarm } from '@/lib/alarm';
import { docsConfig } from '@/lib/docs/config';
import { expireQuotes, purgeQuotes } from '@/lib/docs/public';
import { purgeReminders } from '@/lib/docs/reminders';
import { forwardDue } from '@/lib/events/forward';
import { releaseStaleLlmSpend } from '@/lib/llm-guard';
import { metaLeadsSweeper } from '@/lib/leads/meta-sweep';
import { waSweeper } from '@/lib/wa/sweep';

/**
 * AI-5: the AI web's own housekeeping, run in this process every 30 seconds (started by
 * src/instrumentation.ts). Plumbing of this app's data, like hydromart-digital's outbox sweeps,
 * so it lives in code; business automation belongs to n8n. Deliberately not scheduled BY n8n:
 * the event hand-over must keep trying while n8n is the thing that is down.
 *
 * - every tick: hand due events to n8n (src/lib/events/forward.ts);
 * - every 5 minutes: expire LLM spend reservations older than an hour (README, "Data").
 * - every tick: WhatsApp number 2's own jobs (src/lib/wa/sweep.ts), a no-op while WA2_ENABLED is blank;
 *   and number 3's (the Sales line), a no-op while WA3_ENABLED is blank.
 * - every tick: the Meta Lead Ads worker (src/lib/leads/meta-sweep.ts), a no-op while META_LEADS_ENABLED is blank.
 * - every 10 minutes: quotes past their validity go SENT -> EXPIRED (AI-24b), a no-op while QUOTES_ENABLED and DOC_LINKS_MODE are blank.
 * - every 6 hours: delete billing reminder rows older than 24 months (AI-25c), a no-op while INVOICES_ENABLED is blank;
 *   and the calon mitra records whose retention ran out (AI-13a, src/lib/crm/purge.ts).
 *
 * One tick at a time; a tick that throws is logged and the next one runs as usual.
 */
const TICK_MS = 30_000;
const LLM_EVERY_MS = 5 * 60_000;
const LLM_STALE_MS = 60 * 60_000;
const PURGE_EVERY_MS = 6 * 3_600_000;
const EXPIRE_EVERY_MS = 10 * 60_000;

export function sweeper(db: PrismaClient, n8n: N8nConfig | null, now: () => number = Date.now) {
  let running = false;
  let llmAt = Number.NEGATIVE_INFINITY;
  let purgeAt = Number.NEGATIVE_INFINITY;
  let expireAt = Number.NEGATIVE_INFINITY;
  const wa = waSweeper(db, now);
  const wa3 = waSweeper(db, now, 'SALES');
  const metaLeads = metaLeadsSweeper(db, now);
  return async function tick(): Promise<void> {
    if (running) return;
    running = true;
    try {
      if (n8n) await forwardDue({ db, n8n });
      await wa();
      await wa3();
      await metaLeads();
      if (now() - llmAt >= LLM_EVERY_MS) {
        llmAt = now();
        await releaseStaleLlmSpend(db, new Date(now() - LLM_STALE_MS));
      }
      const docs = docsConfig();
      if ((docs.quotes || docs.links) && now() - expireAt >= EXPIRE_EVERY_MS) {
        expireAt = now();
        // Its own try: a failure alarms and never skips the purges below.
        try {
          await expireQuotes(db, new Date(now()));
        } catch (error) {
          console.error('sweep: the quote expiry failed', error);
          await sendAlarm(`the quote expiry sweep failed (${(error as Error)?.name ?? 'error'}); sent quotes are not being marked expired`);
        }
      }
      if (now() - purgeAt >= PURGE_EVERY_MS) {
        purgeAt = now();
        if (docs.quotes || docs.links) {
          try {
            await purgeQuotes(db);
          } catch (error) {
            console.error('sweep: the quote purge failed', error);
            await sendAlarm(`the quote retention purge failed (${(error as Error)?.name ?? 'error'}); expired quotes are being kept`);
          }
        }
        // AI-25c: the billing reminder rows are kept 24 months; they exist only once INVOICES_ENABLED has been on.
        if (docs.invoices) {
          try {
            await purgeReminders(db);
          } catch (error) {
            console.error('sweep: the reminder purge failed', error);
            await sendAlarm(`the billing reminder retention purge failed (${(error as Error)?.name ?? 'error'}); expired reminders are being kept`);
          }
        }
        // A purge that cannot run (a grant missing, the function absent) must not fail quietly:
        // personal data would then be kept past its time. On-call is told, once per attempt, with
        // the error's name only (never its message).
        try {
          await purgeExpired(db);
        } catch (error) {
          console.error('sweep: the calon mitra purge failed', error);
          await sendAlarm(`the calon mitra retention purge failed (${(error as Error)?.name ?? 'error'}); expired records are being kept`);
        }
      }
    } catch (error) {
      console.error('sweep: a tick failed', error);
    } finally {
      running = false;
    }
  };
}

let started = false;

export function startSweeps(db: PrismaClient): void {
  if (started) return;
  started = true;
  const n8n = n8nConfig();
  // Said once, at start: events are kept but wait until n8n is configured.
  if (!n8n) console.error('sweep: N8N_URL or N8N_TOKEN is not set, so recorded events wait');
  const tick = sweeper(db, n8n);
  setInterval(() => void tick(), TICK_MS).unref();
}
