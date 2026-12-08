import { describe, expect, it } from 'vitest';
import { verifyMetaSignature } from './verify';

// Fixed vectors: the body's exact bytes and the headers computed once with HMAC-SHA256.
const SECRET = 's3cr3t-app-secret-0000000000000000';
const NEXT = 'next-app-secret-00000000000000000';
const BODY = Buffer.from('{"object":"whatsapp_business_account","entry":[]}');
const SIG = 'sha256=1f86b2166354c541fc25337eef162e151ae4f3d76ed61bfaf8c670838e851703';
const SIG_NEXT = 'sha256=cbcc87067973bebcaeb01fd25abef411dde4338795e95d0675e515d255e28be9';
const check = (over: Partial<Parameters<typeof verifyMetaSignature>[0]> = {}) =>
  verifyMetaSignature({ rawBody: BODY, signature: SIG, secrets: [SECRET], ...over });

describe('verifyMetaSignature', () => {
  it('accepts the signature of the raw bytes', () => expect(check()).toBe(true));
  it('refuses one changed byte', () => expect(check({ rawBody: Buffer.from(BODY.toString().replace('entry', 'entrz')) })).toBe(false));
  it('refuses a re-serialised body with another key order', () =>
    expect(check({ rawBody: Buffer.from('{"entry":[],"object":"whatsapp_business_account"}') })).toBe(false));
  it.each([
    ['no prefix', SIG.slice(7)],
    ['uppercase hex', SIG.toUpperCase().replace('SHA256=', 'sha256=')],
    ['shorter', SIG.slice(0, -2)],
    ['longer', `${SIG}00`],
    ['missing', null],
    ['empty', ''],
  ])('refuses a header with %s', (_, signature) => expect(check({ signature })).toBe(false));
  it('never verifies against an empty secret, even one the header was made with', () => {
    expect(check({ secrets: [''] })).toBe(false);
    expect(check({ secrets: [] })).toBe(false);
  });
  it('accepts the next secret during a rotation, and refuses a wrong one', () => {
    expect(check({ signature: SIG_NEXT, secrets: [SECRET, NEXT] })).toBe(true);
    expect(check({ signature: SIG, secrets: [SECRET, NEXT] })).toBe(true);
    expect(check({ signature: SIG_NEXT, secrets: [SECRET, 'another-secret-0000000000000000000'] })).toBe(false);
    expect(check({ signature: SIG_NEXT, secrets: [SECRET] })).toBe(false);
  });
});

describe('cross-repo vector (HD verifies the same bytes with the same header)', () => {
  it('verifies the shared vector', () => {
    const rawBody = Buffer.from('{"object":"whatsapp_business_account","entry":[{"id":"WABA1","changes":[]}]}');
    const signature = 'sha256=ec3c53b5cf3b7cce761f59d899beb3c14056aaf34e4441e9f713b58fd7e4dede';
    expect(verifyMetaSignature({ rawBody, signature, secrets: ['shared-app-secret-00000000000000000000'] })).toBe(true);
  });
});
