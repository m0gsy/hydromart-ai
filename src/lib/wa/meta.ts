import { lineOf, type WaConfig, type WaLine } from './config';
import { templateOf, type WaTemplateName } from './templates';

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
/**
 * An interactive message: up to 3 reply buttons, a list of up to 10 rows, or (AI-1) a request for the customer's location.
 * Ids are the fixed codes the flow reads back (`opt:cap:R100_250M`, `ord:cod:<quoteId>`), never personal data.
 */
export type InteractiveSpec =
  | { type: 'buttons'; text: string; buttons: { id: string; title: string }[] }
  | { type: 'list'; text: string; button: string; rows: { id: string; title: string; description?: string }[] }
  | { type: 'location'; text: string };
export type MetaPayload = { to: string } & (
  | { type: 'text'; text: string }
  | { type: 'template'; template: WaTemplateName; params?: readonly string[] }
  | { type: 'interactive'; interactive: InteractiveSpec }
);

const TIMEOUT_MS = 10_000;

/** Meta's limits for an interactive message; null when it fits, else a short code (nothing is sent). */
export function interactiveError(i: InteractiveSpec): string | null {
  const bad = (x: { id: string; title: string }, title: number) => x.id === '' || x.id.length > 256 || x.title === '' || x.title.length > title;
  if (i.text === '' || i.text.length > 1024) return 'TEXT';
  if (i.type === 'location') return null;
  if (i.type === 'buttons') return i.buttons.length < 1 || i.buttons.length > 3 || i.buttons.some((b) => bad(b, 20)) || new Set(i.buttons.map((b) => b.id)).size !== i.buttons.length ? 'BUTTONS' : null;
  if (i.button === '' || i.button.length > 20) return 'BUTTON_LABEL';
  return i.rows.length < 1 || i.rows.length > 10 || i.rows.some((r) => bad(r, 24) || (r.description?.length ?? 0) > 72) || new Set(i.rows.map((r) => r.id)).size !== i.rows.length ? 'ROWS' : null;
}

/** Template parameters in order, each one line of plain text (Meta refuses newlines and tabs); null when they fit `want`. */
export const paramsError = (params: readonly string[], want: number): string | null =>
  params.length !== want || params.some((p) => p === '' || p.length > 200 || /[\n\t]/.test(p)) ? 'PARAMS' : null;

function bodyOf(p: MetaPayload, line: WaLine): Record<string, unknown> {
  const common = { messaging_product: 'whatsapp', recipient_type: 'individual', to: p.to };
  if (p.type === 'text') return { ...common, type: 'text', text: { preview_url: false, body: p.text } };
  if (p.type === 'interactive') {
    const i = p.interactive;
    const interactive =
      i.type === 'location'
        ? { type: 'location_request_message', body: { text: i.text }, action: { name: 'send_location' } }
        : i.type === 'buttons'
        ? { type: 'button', body: { text: i.text }, action: { buttons: i.buttons.map((b) => ({ type: 'reply', reply: { id: b.id, title: b.title } })) } }
        : { type: 'list', body: { text: i.text }, action: { button: i.button, sections: [{ rows: i.rows.map((r) => ({ id: r.id, title: r.title, ...(r.description ? { description: r.description } : {}) })) }] } };
    return { ...common, type: 'interactive', interactive };
  }
  const t = templateOf(line, p.template);
  if (!t) throw new Error('TEMPLATE_UNKNOWN');
  const components = p.params && p.params.length > 0 ? [{ type: 'body', parameters: p.params.map((text) => ({ type: 'text', text })) }] : undefined;
  return { ...common, type: 'template', template: { name: p.template, language: { code: t.language }, ...(components ? { components } : {}) } };
}

export async function sendToMeta(cfg: Pick<WaConfig, 'accessToken' | 'graphUrl' | 'graphVersion' | 'phoneNumberId' | 'line'>, payload: MetaPayload, fetchImpl: typeof fetch = fetch): Promise<MetaOutcome> {
  try {
    const res = await fetchImpl(`${cfg.graphUrl}/${cfg.graphVersion}/${cfg.phoneNumberId}/messages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${cfg.accessToken}` },
      body: JSON.stringify(bodyOf(payload, lineOf(cfg))),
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
