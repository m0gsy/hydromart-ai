import type { PrismaClient } from '@/generated/prisma/client';
import { sendAlarm } from '@/lib/alarm';
import type { ParsedDelivery } from './contract';
import type { N8nConfig } from './config';

/**
 * AI-5: the event gate's two halves (Plan Eksekusi section 4: forms, Meta webhooks and
 * hydromart-digital's events come to the AI web first, are recorded in its database, then
 * handed to n8n).
 *
 * `recordDelivery` keeps an event the moment it verified, before the ingress answers: the
 * contract asks for the eventId to be stored with the work queued in one step, so a crash after
 * the answer can never lose an event that a replay would then dedupe away.
 *
 * `forwardDue` hands what is due to n8n, one event per request, and marks it FORWARDED only when
 * n8n's workflow finished with it (its webhook answers when the last node ran, so a workflow
 * that failed answers 5xx). Until then it tries again, never giving up: after 30 s, 1, 2, 5 and
 * 10 minutes, then every 15. On-call is told when events reach their third failure and when
 * such events go through, in one alarm per sweep, however many events it names. The work n8n
 * does with an event must therefore be safe to do twice; the first workflow's is
 * (hydromart-digital dedupes its notification on the eventId).
 */

/** How long one hand-over may take before another sweep may try the same event again. */
const LEASE_SECONDS = 120;
/** n8n runs the whole workflow before it answers; 60 s, well inside the lease. */
const TIMEOUT_MS = 60_000;
/** Seconds before the next try, by how many have failed: the first, the second, ... */
const BACKOFF_SECONDS = [30, 60, 120, 300, 600];
const MAX_BACKOFF_SECONDS = 900;
export const ALARM_AT_ATTEMPT = 3;
/** An alarm names at most this many events and counts the rest. */
const NAMED_IN_ALARM = 5;

/** n8n's production webhook for an event: `/webhook/hd-<event, dots and underscores as dashes>`. */
export function webhookPath(event: string): string {
  return `/webhook/hd-${event.replace(/[^a-z0-9]+/g, '-')}`;
}

/** Records a verified event. True when it is new, false for a repeat of one already kept. */
export async function recordDelivery(
  db: Pick<PrismaClient, 'hdEvent'>,
  parsed: Exclude<ParsedDelivery, { kind: 'unusable' }>,
): Promise<boolean> {
  const { envelope } = parsed;
  const { count } = await db.hdEvent.createMany({
    data: [
      {
        eventId: envelope.eventId,
        event: envelope.event,
        deliveryId: envelope.deliveryId,
        occurredAt: envelope.occurredAt,
        data: parsed.kind === 'known' ? parsed.payload : {},
        state: parsed.kind === 'known' ? 'PENDING' : 'IGNORED',
        lastError: parsed.kind === 'ignored' ? parsed.reason.slice(0, 300) : null,
      },
    ],
    skipDuplicates: true,
  });
  return count === 1;
}

type Claimed = {
  event_id: string;
  event: string;
  occurred_at: Date;
  data: Record<string, string | string[]>;
};

export type ForwardDeps = {
  db: Pick<PrismaClient, '$queryRaw'>;
  n8n: N8nConfig;
  fetchImpl?: typeof fetch;
  alarm?: (text: string) => Promise<boolean>;
};

/** Hands one event to n8n. Null when its workflow finished with it, else why not. */
async function handOver(deps: ForwardDeps, row: Claimed): Promise<string | null> {
  try {
    const res = await (deps.fetchImpl ?? fetch)(`${deps.n8n.origin}${webhookPath(row.event)}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${deps.n8n.token}` },
      body: JSON.stringify({
        eventId: row.event_id,
        event: row.event,
        occurredAt: row.occurred_at.toISOString(),
        data: row.data,
      }),
      redirect: 'manual',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    // The body is never kept or logged: n8n's error answers can quote what the workflow handled.
    await res.body?.cancel().catch(() => undefined);
    return res.status >= 200 && res.status < 300 ? null : `n8n answered HTTP ${res.status}`;
  } catch (error) {
    const name = (error as Error)?.name;
    return name === 'TimeoutError'
      ? `no answer from n8n within ${TIMEOUT_MS / 1000} s`
      : `n8n could not be reached (${name || 'error'})`;
  }
}

/** "a, b and 3 more" for an alarm. */
function naming(ids: string[]): string {
  const named = ids.slice(0, NAMED_IN_ALARM).join(', ');
  return ids.length > NAMED_IN_ALARM ? `${named} and ${ids.length - NAMED_IN_ALARM} more` : named;
}

/**
 * Hands every due event to n8n (or only `eventId`, right after the ingress recorded it), at most
 * `limit` in one call. Each event is claimed under its own lease just before its hand-over, so
 * two sweeps never send the same event at once however slow n8n is, and no transaction is held
 * while n8n works. One event's failure never throws; a database error does.
 */
export async function forwardDue(
  deps: ForwardDeps,
  { limit = 20, eventId = null }: { limit?: number; eventId?: string | null } = {},
): Promise<{ forwarded: number; failed: number }> {
  const alarm = deps.alarm ?? sendAlarm;
  let forwarded = 0;
  let failed = 0;
  const stuck: { id: string; reason: string }[] = [];
  const recovered: string[] = [];

  // try/finally: what was learned before a database error is still told.
  try {
    for (let i = 0; i < limit; i++) {
      const [row] = await deps.db.$queryRaw<Claimed[]>`
        UPDATE hd_events SET next_attempt_at = now() + make_interval(secs => ${LEASE_SECONDS})
        WHERE event_id = (
          SELECT event_id FROM hd_events
          WHERE state = 'PENDING'
            AND (next_attempt_at IS NULL OR next_attempt_at <= now())
            AND (${eventId}::text IS NULL OR event_id = ${eventId}::text)
          ORDER BY received_at
          LIMIT 1
          FOR UPDATE SKIP LOCKED
        )
        RETURNING event_id, event, occurred_at, data`;
      if (!row) break;

      const reason = await handOver(deps, row);
      if (reason === null) {
        forwarded += 1;
        const [done] = await deps.db.$queryRaw<{ alerted_at: Date | null }[]>`
          UPDATE hd_events
          SET state = 'FORWARDED', forwarded_at = now(), next_attempt_at = NULL, last_error = NULL
          WHERE event_id = ${row.event_id} AND state = 'PENDING'
          RETURNING alerted_at`;
        if (done?.alerted_at) recovered.push(row.event_id);
        continue;
      }
      failed += 1;
      console.error(`event gate: ${row.event_id} not handed to n8n: ${reason}`);
      const [after] = await deps.db.$queryRaw<{ attempts: number; alerted_at: Date | null }[]>`
        UPDATE hd_events
        SET attempts = attempts + 1,
            next_attempt_at = now() + make_interval(secs => coalesce((${BACKOFF_SECONDS}::int[])[attempts + 1], ${MAX_BACKOFF_SECONDS})),
            last_error = ${reason.slice(0, 300)}
        WHERE event_id = ${row.event_id} AND state = 'PENDING'
        RETURNING attempts, alerted_at`;
      if (after && after.attempts >= ALARM_AT_ATTEMPT && after.alerted_at === null) stuck.push({ id: row.event_id, reason });
    }
  } finally {
    await tellOnCall(deps, alarm, stuck, recovered);
  }
  return { forwarded, failed };
}

/** One alarm for the newly stuck events and one for the recovered ones, never one per event. */
async function tellOnCall(
  deps: ForwardDeps,
  alarm: (text: string) => Promise<boolean>,
  stuck: { id: string; reason: string }[],
  recovered: string[],
): Promise<void> {
  if (stuck.length > 0) {
    const told = await alarm(
      `${stuck.length} event(s) have not reached n8n after ${ALARM_AT_ATTEMPT} or more tries and keep being retried: ` +
        `${naming(stuck.map((s) => s.id))} (last: ${stuck[0]!.reason})`,
    );
    // Only an alarm that was delivered is remembered: when the alert channel is down too, the
    // next failure of these events tries to tell on-call again.
    if (told) {
      // Its own catch: a database that is down here must not hide the error that ended the sweep.
      // Unremembered, the next failure only tells on-call once more.
      try {
        await deps.db.$queryRaw`UPDATE hd_events SET alerted_at = now() WHERE event_id = ANY(${stuck.map((s) => s.id)}::text[])`;
      } catch (error) {
        console.error('event gate: could not record that on-call was told', error);
      }
    }
  }
  if (recovered.length > 0) {
    await alarm(`${recovered.length} event(s) went through to n8n after on-call was told they were stuck: ${naming(recovered)}`);
  }
}
