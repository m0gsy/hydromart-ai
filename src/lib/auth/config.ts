/**
 * AI-3c: the three addresses the sign-in needs, read from the environment.
 *
 * - AI_WEB_URL: this app's own origin. hydromart-digital sends the code to AI_WEB_URL plus
 *   /masuk/callback, which must be, letter for letter, its AI_WEB_RETURN_URL: auth-service
 *   refuses to issue a code for any other address.
 * - HYDROMART_WEB_URL: hydromart-digital's web, whose /ai/masuk page asks for the code under the
 *   person's own session there.
 * - HYDROMART_API_URL: hydromart-digital's public API (the servers entry of its
 *   contracts/ai-v1/auth.openapi.json), where this server trades the code for a token and reads
 *   the keys that verify it.
 *
 * Each is an origin and nothing more, over https (http only for localhost): a code or a token
 * sent in clear text is a session for whoever reads the wire.
 */
export type AuthConfig = {
  aiWebOrigin: string;
  /** Where the code comes back: hydromart-digital's AI_WEB_RETURN_URL must be exactly this. */
  returnUrl: string;
  webOrigin: string;
  apiUrl: string;
  /** Served over https: every cookie is Secure and carries the __Host- prefix. */
  secure: boolean;
};

function origin(name: string, value: string | undefined): string {
  if (!value) throw new Error(`${name} is not set`);
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`${name} is not a URL`);
  }
  const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) {
    throw new Error(`${name} must be https (http only for localhost)`);
  }
  if (url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error(`${name} must be an origin only, like https://example.com`);
  }
  return url.origin;
}

/** The sign-in's addresses. Throws, naming the variable, when one is missing or unsafe. */
export function readAuthConfig(env: Record<string, string | undefined> = process.env): AuthConfig {
  const aiWebOrigin = origin('AI_WEB_URL', env.AI_WEB_URL);
  return {
    aiWebOrigin,
    returnUrl: `${aiWebOrigin}/masuk/callback`,
    webOrigin: origin('HYDROMART_WEB_URL', env.HYDROMART_WEB_URL),
    apiUrl: origin('HYDROMART_API_URL', env.HYDROMART_API_URL),
    secure: aiWebOrigin.startsWith('https:'),
  };
}

/** The same, or null once the reason is logged, so a page can say "not set up" instead of crashing. */
export function authConfig(): AuthConfig | null {
  try {
    return readAuthConfig();
  } catch (error) {
    console.error(`sign-in: ${(error as Error).message}`);
    return null;
  }
}
