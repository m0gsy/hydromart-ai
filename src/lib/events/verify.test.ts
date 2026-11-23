import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { TOLERANCE_SECONDS, verifyDelivery } from './verify';

// hydromart-digital's contracts/ai-v1/events.openapi.json, x-hydromart-signature-test-vector:
// a receiver must produce exactly this signature from these inputs.
const VECTOR = {
  secret: 'contract-test-vector-secret-not-a-real-key-0001',
  timestamp: '1795400100',
  body: '{"id":"7d0c8a52-5f5e-4c51-9a4e-2b9e0f6f3a11","event":"franchise.application_submitted","occurredAt":"2026-11-23T02:15:00.000Z","eventId":"franchise.application_submitted:3f1e2d4c-8b7a-4f60-9e21-5c4b3a291807","data":{"city":"Bekasi","province":"Jawa Barat","applicationId":"3f1e2d4c-8b7a-4f60-9e21-5c4b3a291807"}}',
  signature: 'sha256=1a7c1beb56aec596c1c7a070be9d842f372fb7343f5b71c3cfaedf8f6c084380',
};

const base = {
  rawBody: Buffer.from(VECTOR.body),
  timestamp: VECTOR.timestamp,
  signature: VECTOR.signature,
  secrets: [VECTOR.secret],
  nowSeconds: Number(VECTOR.timestamp),
};

describe('verifyDelivery', () => {
  it('accepts the contract test vector', () => {
    expect(verifyDelivery(base)).toBe('ok');
  });

  it('verifies the raw bytes, so a re-serialised body does not pass', () => {
    const reordered = JSON.stringify(JSON.parse(VECTOR.body), null, 1);
    expect(verifyDelivery({ ...base, rawBody: Buffer.from(reordered) })).toBe('bad-signature');
  });

  it('accepts the next secret during a rotation, in either position', () => {
    const next = 'n'.repeat(40);
    expect(verifyDelivery({ ...base, secrets: [next, VECTOR.secret] })).toBe('ok');
    expect(verifyDelivery({ ...base, secrets: [VECTOR.secret, next] })).toBe('ok');
    expect(verifyDelivery({ ...base, secrets: [next] })).toBe('bad-signature');
  });

  it('holds the timestamp to 300 seconds either side of this clock', () => {
    const at = Number(VECTOR.timestamp);
    expect(verifyDelivery({ ...base, nowSeconds: at + TOLERANCE_SECONDS })).toBe('ok');
    expect(verifyDelivery({ ...base, nowSeconds: at - TOLERANCE_SECONDS })).toBe('ok');
    expect(verifyDelivery({ ...base, nowSeconds: at + TOLERANCE_SECONDS + 1 })).toBe('stale');
    expect(verifyDelivery({ ...base, nowSeconds: at - TOLERANCE_SECONDS - 1 })).toBe('stale');
  });

  it('refuses a missing or malformed timestamp before looking at the signature', () => {
    expect(verifyDelivery({ ...base, timestamp: null })).toBe('stale');
    expect(verifyDelivery({ ...base, timestamp: '179540010' })).toBe('stale');
    expect(verifyDelivery({ ...base, timestamp: '1795400100.5' })).toBe('stale');
  });

  it('signs the timestamp too: the same body under another timestamp fails', () => {
    const later = String(Number(VECTOR.timestamp) + 1);
    expect(verifyDelivery({ ...base, timestamp: later })).toBe('bad-signature');
    const resigned = 'sha256=' + createHmac('sha256', VECTOR.secret).update(`${later}.${VECTOR.body}`).digest('hex');
    expect(verifyDelivery({ ...base, timestamp: later, signature: resigned })).toBe('ok');
  });

  it('refuses a signature that is missing, upper-case, short or for another scheme', () => {
    for (const signature of [null, VECTOR.signature.toUpperCase(), VECTOR.signature.slice(0, -2), VECTOR.signature.replace('sha256', 'sha512')]) {
      expect(verifyDelivery({ ...base, signature })).toBe('bad-signature');
    }
  });

  it('never verifies with no secret at all', () => {
    expect(verifyDelivery({ ...base, secrets: [] })).toBe('bad-signature');
  });
});
