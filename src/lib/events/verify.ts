import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * AI-5: checks one delivery from hydromart-digital the way its contract says
 * (contracts/ai-v1/events.openapi.json, info.description, "Verifying a delivery"): over the raw
 * body bytes, never a re-serialised copy; the timestamp within 300 seconds of this clock; then
 * `sha256=` plus the lowercase hex HMAC-SHA256 of `<timestamp>.<raw body>`, compared in
 * constant time. Only the timestamp and the body are signed, so nothing else in the request is
 * trusted afterwards.
 */
export const TOLERANCE_SECONDS = 300;

export type Verdict = 'ok' | 'stale' | 'bad-signature';

export function verifyDelivery(input: {
  rawBody: Buffer;
  timestamp: string | null;
  signature: string | null;
  /** The current secret first; during a rotation the next one too (README, "Events"). */
  secrets: readonly string[];
  nowSeconds: number;
}): Verdict {
  const { rawBody, timestamp, signature, secrets, nowSeconds } = input;
  if (!timestamp || !/^[0-9]{10}$/.test(timestamp)) return 'stale';
  if (Math.abs(nowSeconds - Number(timestamp)) > TOLERANCE_SECONDS) return 'stale';
  if (!signature || !/^sha256=[0-9a-f]{64}$/.test(signature)) return 'bad-signature';
  const given = Buffer.from(signature.slice('sha256='.length), 'hex');
  let match = false;
  // Every secret is tried, a match or not, so the time taken does not say which one matched.
  for (const secret of secrets) {
    const expected = createHmac('sha256', secret)
      .update(`${timestamp}.`)
      .update(rawBody)
      .digest();
    if (timingSafeEqual(expected, given)) match = true;
  }
  return match ? 'ok' : 'bad-signature';
}
