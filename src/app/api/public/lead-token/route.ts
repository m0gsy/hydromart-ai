import { corsFor, leadFormConfig } from '@/lib/leads/config';
import { clientIp, Limits } from '@/lib/leads/limits';
import { issueToken } from '@/lib/leads/token';

export const dynamic = 'force-dynamic';

/**
 * AI-15: the signed form token for the public site's Konsultasi page. The site holds no secret, so its script asks
 * here (README, "Formulir publik"); the token is the AI-14 one, so the leads route checks it unchanged (3 s minimum
 * fill time from this moment). Closed (blank LEAD_FORM_*) answers 200 {code: CLOSED} and issues nothing: a 503 would
 * log a console error on every visit of the public Konsultasi page while the form is closed.
 */
const PER_HOUR = 60;
const limits = new Limits();

const reply = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  Response.json(body, { status, headers: { 'cache-control': 'no-store', vary: 'Origin', ...headers } });

export async function GET(request: Request) {
  const config = leadFormConfig();
  if (!config) return reply(200, { code: 'CLOSED' });
  const origin = request.headers.get('origin');
  const own = (() => {
    try {
      return new URL(process.env.AI_WEB_URL ?? '').origin;
    } catch {
      return null;
    }
  })();
  // A same-origin GET carries no Origin header; any other origin must be on the list, as for the leads route.
  if (origin && origin !== own && !config.origins.includes(origin)) return reply(403, { code: 'ORIGIN' });
  const ip = clientIp(request.headers);
  const wait = Math.ceil(limits.wait(`tok:${ip}`, PER_HOUR, 3_600_000) / 1000);
  if (wait > 0) return reply(429, { code: 'LIMIT' }, { 'retry-after': String(wait) });
  limits.add(`tok:${ip}`);
  return reply(200, { token: issueToken(config.secret) }, corsFor(origin, config.origins));
}
