import type { WaConfig } from './config';
import { WA2_TEMPLATES, type WaTemplateName } from './templates';

/**
 * AI-10: the one call to Meta's Graph API (`POST /{version}/{phone number id}/messages`), the only
 * place that holds the access token. Never logs the token, the number or the text: callers see an
 * outcome, and a log line carries a status or an error name only.
 *
 * - sent: Meta accepted it (`wamid`);
 * - permanent: Meta refused for good (a 4xx other than auth and 429: 131026 undeliverable, 132xxx template
 *   errors, 131047 window closed); the caller marks FAILED and gives the cap back;
 * - retry: 429, 5xx, a network error, a timeout, and 401/403 (a token the owner must fix, not a bad message).
 */
export type MetaOutcome = { kind: 'sent'; wamid: string } | { kind: 'permanent'; code: string } | { kind: 'retry'; why: string };
export type MetaPayload = { to: string } & ({ type: 'text'; text: string } | { type: 'template'; template: WaTemplateName });

const TIMEOUT_MS = 10_000;

function bodyOf(p: MetaPayload): Record<string, unknown> {
  const common = { messaging_product: 'whatsapp', recipient_type: 'individual', to: p.to };
  if (p.type === 'text') return { ...common, type: 'text', text: { preview_url: false, body: p.text } };
  const t = WA2_TEMPLATES[p.template];
  return { ...common, type: 'template', template: { name: p.template, language: { code: t.language } } };
}

export async function sendToMeta(cfg: Pick<WaConfig, 'accessToken' | 'graphUrl' | 'graphVersion' | 'phoneNumberId'>, payload: MetaPayload, fetchImpl: typeof fetch = fetch): Promise<MetaOutcome> {
  try {
    const res = await fetchImpl(`${cfg.graphUrl}/${cfg.graphVersion}/${cfg.phoneNumberId}/messages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${cfg.accessToken}` },
      body: JSON.stringify(bodyOf(payload)),
      redirect: 'manual',
      cache: 'no-store',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const json: unknown = await res.json().catch(() => null);
    const o = typeof json === 'object' && json !== null ? (json as Record<string, unknown>) : {};
    if (res.ok) {
      const id = (Array.isArray(o.messages) ? (o.messages[0] as { id?: unknown } | undefined) : undefined)?.id;
      return typeof id === 'string' && id !== '' ? { kind: 'sent', wamid: id } : { kind: 'retry', why: 'ANSWER' };
    }
    if (res.status === 429 || res.status >= 500 || res.status === 401 || res.status === 403 || res.status === 408) return { kind: 'retry', why: `HTTP_${res.status}` };
    const code = (o.error as { code?: unknown } | undefined)?.code;
    return { kind: 'permanent', code: typeof code === 'number' || typeof code === 'string' ? String(code).slice(0, 40) : `HTTP_${res.status}` };
  } catch (error) {
    return { kind: 'retry', why: (error as Error)?.name || 'ERROR' };
  }
}
