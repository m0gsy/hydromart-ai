/**
 * AI-5: tells on-call. The same channel and body as hydromart-digital's own alerts
 * (ALERT_WEBHOOK_URL; its scripts/lib/deploy-common.sh `alert` posts `{"text","content"}`, which
 * a Slack and a Discord webhook both read), so the AI web's alarms land where every other one
 * does. Without a URL the alarm only reaches this app's log, and the caller is told so.
 *
 * Text only, one line, at most 1,800 characters (Discord takes 2,000). Never put a name, a
 * phone number or a response body in it.
 */
const MAX = 1800;

export async function sendAlarm(
  text: string,
  {
    env = process.env,
    fetchImpl = fetch,
  }: { env?: Record<string, string | undefined>; fetchImpl?: typeof fetch } = {},
): Promise<boolean> {
  const message = `[AI web] ${text}`.replace(/[\u0000-\u001f\u007f]+/g, ' ').slice(0, MAX);
  console.error(`alarm: ${message}`);
  const url = env.ALERT_WEBHOOK_URL;
  if (!url) return false;
  try {
    const res = await fetchImpl(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text: message, content: message }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) console.error(`alarm: the alert webhook answered ${res.status}`);
    return res.ok;
  } catch (error) {
    console.error(`alarm: the alert webhook could not be reached: ${(error as Error).name}`);
    return false;
  }
}
