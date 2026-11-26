import type { PrismaClient } from '@/generated/prisma/client';
import type { EventGateConfig } from './config';
import { parseDelivery } from './contract';
import { recordDelivery } from './forward';
import type { OnboardResult } from '@/lib/crm/onboarded';
import { verifyDelivery } from './verify';

/** A delivery is a few hundred bytes; anything past this is not one of hydromart-digital's. */
export const MAX_BODY_BYTES = 64 * 1024;

export type IngressDeps = {
  db: Pick<PrismaClient, 'hdEvent'>;
  config: EventGateConfig | null;
  nowSeconds: number;
  /** An event the AI web handles itself (depot.onboarded): idempotent, and a throw is a 503 the producer retries. */
  onboard: (payload: { prospectId: string; depotId: string; depotCode: string; occurredAt: string }) => Promise<OnboardResult>;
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
  if (parsed.kind === 'handled') {
    try {
      const result = await deps.onboard({ prospectId: parsed.payload.prospectId!, depotId: parsed.payload.depotId!, depotCode: parsed.payload.depotCode!, occurredAt: parsed.payload.occurredAt! });
      // A depot activated for a calon mitra the CRM does not hold as WON is worth a look, never a retry.
      if (result === 'unknown' || result === 'not_won') deps.alarmLater(`event ${parsed.envelope.eventId}: depot.onboarded for a calon mitra that is ${result === 'unknown' ? 'not known here' : 'not WON'}`);
    } catch (error) {
      console.error('event gate: could not apply depot.onboarded', (error as Error)?.name);
      return 503;
    }
  }
  let created: boolean;
  try {
    created = await recordDelivery(deps.db, parsed);
  } catch (error) {
    console.error('event gate: could not record an event', error);
    return 503;
  }
  if (!created) return 204;
  if (parsed.kind === 'known') {
    deps.forwardLater(parsed.envelope.eventId);
  } else if (parsed.kind === 'handled') {
    // Applied above; kept for dedupe.
  } else if (parsed.unknownEvent) {
    // An endpoint subscribed to more than a workflow takes: kept for dedupe, nothing to do.
    console.warn(`event gate: ${parsed.envelope.eventId} recorded, no workflow takes ${parsed.envelope.event}`);
  } else {
    deps.alarmLater(`event ${parsed.envelope.eventId} was ignored: ${parsed.reason}`);
  }
  return 204;
}
