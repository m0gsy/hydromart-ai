import { sendAlarm } from '@/lib/alarm';
import { n8nConfig } from '@/lib/events/config';
import { readBody } from '@/lib/http-body';
import { AlarmThrottle, bearerMatches, failureAlarm, readFailure } from '@/lib/n8n-failure';

export const dynamic = 'force-dynamic';

const throttle = new AlarmThrottle();

/**
 * AI-5: n8n's alarm workflow reports here when any workflow failed (Plan Eksekusi: a failed
 * workflow alarms on-call). n8n holds no alert channel of its own (it keeps the AI web's token
 * and the machine account, nothing else), so this app tells on-call for it. Called only by n8n
 * over the private network with the shared N8N_TOKEN; the public site refuses /api/internal/*
 * before it gets here (hydromart-digital's infra/caddy/sites/aiweb.caddy).
 *
 * 204 once the alarm went out or was held back by the per-workflow window; 503 when it could not
 * go out, which fails n8n's alarm run and so stays visible among its failed executions.
 */
export async function POST(request: Request) {
  const n8n = n8nConfig();
  if (!n8n) return new Response(null, { status: 503 });
  if (!bearerMatches(request.headers.get('authorization'), n8n.token)) return new Response(null, { status: 401 });
  const raw = await readBody(request, 16 * 1024);
  if (!raw) return new Response(null, { status: 413 });
  let body: unknown;
  try {
    body = JSON.parse(raw.toString('utf8'));
  } catch {
    return new Response(null, { status: 400 });
  }
  const failure = readFailure(body);
  if (!failure) return new Response(null, { status: 400 });
  const suppressed = throttle.admit(failure.workflow);
  if (suppressed === null) return new Response(null, { status: 204 });
  if (await sendAlarm(failureAlarm(failure, suppressed))) return new Response(null, { status: 204 });
  throttle.undo(failure.workflow, suppressed);
  return new Response(null, { status: 503 });
}
