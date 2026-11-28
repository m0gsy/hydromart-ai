import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Meta's `X-Hub-Signature-256`: `sha256=` plus the lowercase hex HMAC-SHA256 of the RAW request
 * bytes under the app secret (no timestamp, unlike src/lib/events/verify.ts). The current secret
 * first; during a rotation the next one too. Every secret is tried, match or not, so the time
 * taken does not say which one matched; an empty secret never verifies.
 */
export function verifyMetaSignature(input: { rawBody: Buffer; signature: string | null; secrets: readonly string[] }): boolean {
  const { rawBody, signature, secrets } = input;
  if (!signature || !/^sha256=[0-9a-f]{64}$/.test(signature)) return false;
  const given = Buffer.from(signature.slice('sha256='.length), 'hex');
  let match = false;
  for (const secret of secrets) {
    if (secret === '') continue;
    if (timingSafeEqual(createHmac('sha256', secret).update(rawBody).digest(), given)) match = true;
  }
  return match;
}
