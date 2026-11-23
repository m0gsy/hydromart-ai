/**
 * AI-5: the settings of the event gate, read from the environment (README, "Events and n8n").
 *
 * - HD_EVENT_SECRET: the signing secret hydromart-digital's /hq/webhooks showed once, when the
 *   endpoint `<AI_WEB_URL>/api/ingress/hd` was registered. HD_EVENT_SECRET_NEXT holds the next
 *   one during a rotation: both verify until the old one is dropped.
 * - N8N_URL: n8n's origin on the private network (`http://n8n:5678` on the server). n8n has no
 *   public route; this app is its only way in.
 * - N8N_TOKEN: the bearer token between this app and n8n, both ways: this app presents it to
 *   n8n's webhooks, and n8n presents it to /api/internal/n8n/*.
 *
 * A secret is 32 to 200 printable ASCII characters with no spaces, as hydromart-digital's
 * contract makes its webhook secrets.
 */
const SECRET = /^[!-~]{32,200}$/;

export type EventGateConfig = {
  /** The current signing secret first, then the next one when a rotation is under way. */
  secrets: string[];
};

export type N8nConfig = {
  origin: string;
  token: string;
};

function secret(name: string, value: string | undefined): string {
  if (!value || !SECRET.test(value)) throw new Error(`${name} must be 32 to 200 printable characters with no spaces`);
  return value;
}

export function readEventGateConfig(env: Record<string, string | undefined> = process.env): EventGateConfig {
  const secrets = [secret('HD_EVENT_SECRET', env.HD_EVENT_SECRET)];
  if (env.HD_EVENT_SECRET_NEXT) secrets.push(secret('HD_EVENT_SECRET_NEXT', env.HD_EVENT_SECRET_NEXT));
  return { secrets };
}

export function readN8nConfig(env: Record<string, string | undefined> = process.env): N8nConfig {
  const raw = env.N8N_URL;
  if (!raw) throw new Error('N8N_URL is not set');
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('N8N_URL is not a URL');
  }
  // Plain http is right here: n8n sits on the server's private network, which nothing else joins.
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('N8N_URL must be an origin only, like http://n8n:5678');
  }
  return { origin: url.origin, token: secret('N8N_TOKEN', env.N8N_TOKEN) };
}

/** The same, or null once the reason is logged, so a caller can answer 503 instead of crashing. */
export function eventGateConfig(): EventGateConfig | null {
  try {
    return readEventGateConfig();
  } catch (error) {
    console.error(`event gate: ${(error as Error).message}`);
    return null;
  }
}

export function n8nConfig(): N8nConfig | null {
  try {
    return readN8nConfig();
  } catch (error) {
    console.error(`n8n: ${(error as Error).message}`);
    return null;
  }
}
