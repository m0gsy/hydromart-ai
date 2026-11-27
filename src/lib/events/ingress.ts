import type { PrismaClient } from '@/generated/prisma/client';
import type { EventGateConfig } from './config';
import { ALSO_HANDLED_IN_APP, parseDelivery, type ParsedDelivery } from './contract';
import { recordDelivery } from './forward';
import type { OnboardResult } from '@/lib/crm/onboarded';
import { verifyDelivery } from './verify';

/**
 * Whether a throw is a Postgres data exception (SQLSTATE class 22: an invalid uuid, a time out of
 * range, a value too long): the same delivery would fail the same way on every retry, so it is
 * poison, not an outage. Prisma wraps the code differently by route (a raw query, the driver
 * adapter), so the error, its cause and its meta are all looked at, and the text last.
 */
export function isDataException(error: unknown, depth = 0): boolean {
  if (typeof error !== 'object' || error === null || depth > 4) return false;
  const e = error as { code?: unknown; originalCode?: unknown; meta?: unknown; cause?: unknown; message?: unknown };
  const class22 = (v: unknown) => typeof v === 'string' && /^22[0-9A-Z]{3}$/.test(v);
  if (class22(e.code) || class22(e.originalCode)) return true;
  const meta = e.meta as { code?: unknown; driverAdapterError?: unknown } | undefined;
  if (meta && (class22(meta.code) || isDataException(meta.driverAdapterError, depth + 1))) return true;
  if (isDataException(e.cause, depth + 1)) return true;
  return typeof e.message === 'string' && /(?:Code: `|SQLSTATE |code )22[0-9A-Z]{3}/.test(e.message);
}

/**
 * A failing handler is retried by the producer, so the same event would alarm on every retry. One
 * alarm per event id per hour. The map lives in this process only (a restart forgets it, which at
 * worst repeats one alarm, and each instance of a scaled-out app keeps its own, so the ceiling is one
 * alarm per event per hour per instance). Past RETRY_ALARM_MAX ids the expired entries go, and then the
 * oldest, so it can never grow without bound.
 */
const RETRY_ALARM_SECONDS = 3600;
const RETRY_ALARM_MAX = 5000;
const retryAlarms = new Map<string, number>();
/** For tests: how many event ids the alarm map holds. */
export const retryAlarmCount = () => retryAlarms.size;
export function forgetRetryAlarms() {
  retryAlarms.clear();
}
export function dueRetryAlarm(eventId: string, nowSeconds: number): boolean {
  const last = retryAlarms.get(eventId);
  if (last !== undefined && nowSeconds - last < RETRY_ALARM_SECONDS) return false;
  if (retryAlarms.size >= RETRY_ALARM_MAX) {
    for (const [id, at] of retryAlarms) if (nowSeconds - at >= RETRY_ALARM_SECONDS) retryAlarms.delete(id);
    // A Map keeps insertion order: the first keys are the oldest.
    while (retryAlarms.size >= RETRY_ALARM_MAX) retryAlarms.delete(retryAlarms.keys().next().value as string);
  }
  retryAlarms.set(eventId, nowSeconds);
  return true;
}

/** A delivery is a few hundred bytes; anything past this is not one of hydromart-digital's. */
export const MAX_BODY_BYTES = 64 * 1024;

export type IngressDeps = {
  db: Pick<PrismaClient, 'hdEvent'>;
  config: EventGateConfig | null;
  nowSeconds: number;
  /** An event the AI web handles itself (depot.onboarded): idempotent, and a throw is a 503 the producer retries. */
  onboard: (payload: { prospectId: string; depotId: string; depotCode: string; occurredAt: string }) => Promise<OnboardResult>;
  /** depot.quality_hold_changed: keeps the depot's state; false when the event was older or a repeat. Idempotent, a throw is a 503. */
  applyHold: (payload: { depotId: string; status: string; changedAt: string }) => Promise<boolean>;
  /** Work for after the answer: hand a new event to n8n. */
  forwardLater: (eventId: string) => void;
  /** Work for after the answer: tell on-call something is wrong with what hydromart sent. */
  alarmLater: (text: string) => void;
};

/**
 * AI-5: one delivery from hydromart-digital (contracts/ai-v1/events.openapi.json), answered as
 * its contract asks. 503 when this app holds no signing secret, or the database did not take
 * the event (both retried by the producer); 401 for a stale timestamp or a signature that does
 * not verify; 2xx for anything verified, a repeat or an event no workflow takes included,
 * because the producer would only send the identical body again. The status is all it answers.
 */
export async function receiveDelivery(
  rawBody: Buffer,
  headers: Headers,
  deps: IngressDeps,
): Promise<number> {
  if (!deps.config) return 503;
  const verdict = verifyDelivery({
    rawBody,
    timestamp: headers.get('x-hydromart-timestamp'),
    signature: headers.get('x-hydromart-signature'),
    secrets: deps.config.secrets,
    nowSeconds: deps.nowSeconds,
  });
  if (verdict !== 'ok') {
    console.warn(`event gate: refused a delivery (${verdict})`);
    return 401;
  }

  const parsed = parseDelivery(rawBody.toString('utf8'), 'ingress');
  if (parsed.kind === 'unusable') {
    // Signed by hydromart-digital and still not an event: a bug on one side or the other.
    deps.alarmLater(`hydromart-digital sent a signed delivery that is not an event (${parsed.reason}); it was dropped`);
    return 204;
  }
  let poison = false;
  let toRecord: Exclude<ParsedDelivery, { kind: 'unusable' }> = parsed;
  const apply =
    parsed.kind === 'handled'
      ? async () => {
          const p = parsed.payload;
          const result = await deps.onboard({ prospectId: p.prospectId!, depotId: p.depotId!, depotCode: p.depotCode!, occurredAt: p.occurredAt! });
          // A depot activated for a calon mitra the CRM does not hold as WON is worth a look, never a retry.
          if (result === 'unknown' || result === 'not_won' || result === 'depot_taken') {
            const why = { unknown: 'not known here', not_won: 'not WON', depot_taken: 'for a depot that already marks another calon mitra' }[result];
            deps.alarmLater(`event ${parsed.envelope.eventId}: depot.onboarded for a calon mitra that is ${why}`);
          }
        }
      : parsed.kind === 'known' && ALSO_HANDLED_IN_APP.includes(parsed.envelope.event)
        ? async () => {
            const p = parsed.payload as { depotId: string; status: string; changedAt: string };
            await deps.applyHold(p);
          }
        : null;
  if (apply) {
    try {
      await apply();
    } catch (error) {
      const event = parsed.envelope.event;
      console.error(`event gate: could not apply ${event}`, (error as Error)?.name);
      if (isDataException(error)) {
        // The same data fails the same way on every retry: record it, say so once below, answer 2xx.
        poison = true;
        // Not handed to n8n either: it would announce a state the app refused to keep.
        toRecord = { kind: 'ignored', envelope: parsed.envelope, reason: 'the database refused the data', unknownEvent: false };
      } else {
        // An outage or a bug of ours: the producer retries, and on-call hears of it once an hour.
        if (dueRetryAlarm(parsed.envelope.eventId, deps.nowSeconds)) deps.alarmLater(`event ${parsed.envelope.eventId}: ${event} could not be applied and is being retried`);
        return 503;
      }
    }
  }
  let created: boolean;
  try {
    created = await recordDelivery(deps.db, toRecord);
  } catch (error) {
    console.error('event gate: could not record an event', error);
    return 503;
  }
  if (!created) return 204;
  if (poison) {
    deps.alarmLater(`event ${parsed.envelope.eventId}: ${parsed.envelope.event} was refused by the database as data it cannot hold, and was dropped`);
  } else if (toRecord.kind === 'known') {
    deps.forwardLater(parsed.envelope.eventId);
  } else if (toRecord.kind === 'ignored') {
    if (toRecord.unknownEvent) {
      // An endpoint subscribed to more than a workflow takes: kept for dedupe, nothing to do.
      console.warn(`event gate: ${parsed.envelope.eventId} recorded, no workflow takes ${parsed.envelope.event}`);
    } else {
      deps.alarmLater(`event ${parsed.envelope.eventId} was ignored: ${toRecord.reason}`);
    }
  }
  // A handled event was applied above and is kept for dedupe.
  return 204;
}
