import { generateKeyPairSync, sign, type KeyObject } from 'node:crypto';

/**
 * Tests only: an ES256 key pair standing in for auth-service's, the JWKS it would publish, and
 * tokens signed the way its external-token-signer.ts signs them.
 */
export function testSigner(kid = 'test-key') {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = { ...(publicKey.export({ format: 'jwk' }) as Record<string, string>), kid, use: 'sig', alg: 'ES256' };
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return {
    kid,
    publicKey,
    jwks: { keys: [jwk] },
    keys: new Map<string, KeyObject>([[kid, publicKey]]),
    /** A token with these claims over the defaults; `header` replaces fields of the header. */
    token(claims: Record<string, unknown> = {}, header: Record<string, unknown> = {}, nowMs = Date.now()): string {
      const iat = Math.floor(nowMs / 1000);
      const head = part({ alg: 'ES256', typ: 'JWT', kid, ...header });
      const body = part({
        iss: 'hydromart-auth',
        aud: 'hydromart-ai',
        sub: 'staff-1',
        role: 'HEAD_OFFICE',
        depotId: null,
        iat,
        exp: iat + 900,
        ...claims,
      });
      const signature = sign('sha256', Buffer.from(`${head}.${body}`), { key: privateKey, dsaEncoding: 'ieee-p1363' });
      return `${head}.${body}.${signature.toString('base64url')}`;
    },
  };
}

/** A fetch answering JSON per path; anything else is a 404. Records every call. */
export function fakeFetch(routes: Record<string, (init?: RequestInit) => { status?: number; body: unknown }>) {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const impl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    calls.push({ url, init });
    const route = routes[new URL(url).pathname];
    if (!route) return new Response('{}', { status: 404 });
    const { status = 200, body } = route(init);
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  return { impl, calls };
}
