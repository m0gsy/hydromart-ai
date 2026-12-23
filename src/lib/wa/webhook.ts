/**
 * AI-10: what Meta's webhook body says, reduced to the few fields number 2 uses. Pure: no database,
 * no clock. Anything that is not for our WABA and phone number id, or has a shape we do not know,
 * is dropped (the route still answers 200: a retry would change nothing).
 */
export type InMessage = {
  wamid: string;
  /** Digits as Meta writes them (`62...`); normalised by the caller. */
  from: string;
  profileName: string | null;
  at: Date | null;
  /** null = not a text message (image, audio, location, sticker, button...): stored without a body. */
  text: string | null;
  /**
   * SA-1: the fixed id of a tapped button or chosen list row (`interactive.button_reply|list_reply`, or the
   * legacy `button` payload). `text` stays null for these, so number 2 stores them as before.
   */
  reply?: { id: string; title: string | null };
  /** AI-1: a shared location (`type: location`); `text` stays null. Only the pin, never its name or address. */
  location?: { lat: number; lng: number };
};
export type InStatus = {
  wamid: string;
  status: 'sent' | 'delivered' | 'read' | 'failed';
  at: Date | null;
  /** `pricing.billable`; null when Meta did not say. */
  billable: boolean | null;
  errorCode: string | null;
  /** `recipient_id` (digits as Meta writes them); only set when Meta sent one. */
  recipient?: string;
};
export type InTemplate = { key: string; name: string; language: string; status: 'SUBMITTED' | 'APPROVED' | 'REJECTED' | 'PAUSED'; reason: string | null };
export type ParsedWebhook = { messages: InMessage[]; statuses: InStatus[]; templates: InTemplate[] };

const MAX_TEXT = 4096;
const MAX_NAME = 60;
/** Kinds Meta sends that are not a customer writing to us: no reply, nothing stored. */
const SKIPPED_TYPES = new Set(['reaction', 'system', 'unknown', 'ephemeral']);

const obj = (v: unknown): Record<string, unknown> | null => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown, max: number): string | null => (typeof v === 'string' && v.length > 0 && v.length <= max ? v : null);

/** Meta's unix seconds (a string) as a date; null when it is not one. */
function seconds(v: unknown): Date | null {
  const n = typeof v === 'string' ? Number(v) : typeof v === 'number' ? v : NaN;
  return Number.isFinite(n) && n > 0 ? new Date(n * 1000) : null;
}

/** A name or text without control characters (a newline stays in a message). */
const clean = (s: string, keepNewline: boolean): string => s.replace(keepNewline ? /[\u0000-\u0009\u000b-\u001f\u007f]/g : /[\u0000-\u001f\u007f]/g, '');

/** A tapped button or chosen row; null when the message is not one. */
function replyOf(msg: Record<string, unknown>): { id: string; title: string | null } | null {
  let id: string | null = null;
  let title: string | null = null;
  if (msg.type === 'interactive') {
    const i = obj(msg.interactive);
    const r = obj(i?.type === 'button_reply' ? i.button_reply : i?.type === 'list_reply' ? i.list_reply : null);
    id = str(r?.id, 256);
    title = str(r?.title, 200);
  } else if (msg.type === 'button') {
    const b = obj(msg.button);
    id = str(b?.payload, 256);
    title = str(b?.text, 200);
  }
  return id ? { id: clean(id, false), title: title ? clean(title, false).trim().slice(0, 60) || null : null } : null;
}

const TEMPLATE_STATUS: Record<string, InTemplate['status']> = { APPROVED: 'APPROVED', REJECTED: 'REJECTED', PAUSED: 'PAUSED', DISABLED: 'PAUSED', PENDING: 'SUBMITTED' };

/** null when the body is not a WhatsApp Business Account notification at all. */
export function parseWebhook(body: unknown, ids: { wabaId: string; phoneNumberId: string }): ParsedWebhook | null {
  const root = obj(body);
  if (!root || root.object !== 'whatsapp_business_account') return null;
  const out: ParsedWebhook = { messages: [], statuses: [], templates: [] };
  for (const e of arr(root.entry)) {
    const entry = obj(e);
    if (!entry || entry.id !== ids.wabaId) continue;
    for (const c of arr(entry.changes)) {
      const change = obj(c);
      const value = obj(change?.value);
      if (!change || !value) continue;
      if (change.field === 'message_template_status_update') {
        const name = str(value.message_template_name, 512);
        const language = str(value.message_template_language, 20);
        const status = TEMPLATE_STATUS[String(value.event).toUpperCase()];
        if (name && language && status) {
          const time = seconds(entry.time)?.getTime() ?? 0;
          out.templates.push({ key: `tpl:${String(value.message_template_id ?? name)}:${String(value.event)}:${time}`, name, language, status, reason: str(value.reason, 300) });
        }
        continue;
      }
      if (change.field !== 'messages' || obj(value.metadata)?.phone_number_id !== ids.phoneNumberId) continue;
      const names = new Map<string, string>();
      for (const ct of arr(value.contacts)) {
        const contact = obj(ct);
        const wa = str(contact?.wa_id, 32);
        const name = str(obj(contact?.profile)?.name, 200);
        if (wa && name) names.set(wa, clean(name, false).trim().slice(0, MAX_NAME));
      }
      for (const m of arr(value.messages)) {
        const msg = obj(m);
        const wamid = str(msg?.id, 200);
        const from = str(msg?.from, 32);
        if (!msg || !wamid || !from || SKIPPED_TYPES.has(String(msg.type))) continue;
        const body = msg.type === 'text' ? obj(msg.text)?.body : null;
        const reply = replyOf(msg);
        const pin = msg.type === 'location' ? obj(msg.location) : null;
        const lat = typeof pin?.latitude === 'number' ? pin.latitude : Number.NaN;
        const lng = typeof pin?.longitude === 'number' ? pin.longitude : Number.NaN;
        const location = Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : null;
        out.messages.push({
          wamid,
          from,
          profileName: names.get(from) || null,
          at: seconds(msg.timestamp),
          text: typeof body === 'string' ? clean(body, true).slice(0, MAX_TEXT) : null,
          ...(reply ? { reply } : {}),
          ...(location ? { location } : {}),
        });
      }
      for (const s of arr(value.statuses)) {
        const st = obj(s);
        const wamid = str(st?.id, 200);
        const status = st?.status;
        if (!st || !wamid || (status !== 'sent' && status !== 'delivered' && status !== 'read' && status !== 'failed')) continue;
        const billable = obj(st.pricing)?.billable;
        const first = obj(arr(st.errors)[0]);
        out.statuses.push({
          wamid,
          status,
          at: seconds(st.timestamp),
          billable: typeof billable === 'boolean' ? billable : null,
          errorCode: first ? String(first.code ?? 'ERROR').slice(0, 40) : null,
          ...(typeof st.recipient_id === 'string' && /^[0-9]{5,30}$/.test(st.recipient_id) ? { recipient: st.recipient_id } : {}),
        });
      }
    }
  }
  return out;
}

/** Message time clamped into the past: a clock far in the future must not open a window past 24 h. */
export const messageTime = (at: Date | null, now: Date): Date => (at && at.getTime() <= now.getTime() ? at : now);

const RANK = { sent: 1, delivered: 2, read: 3 } as const;
export type DeliveryState = 'RECEIVED' | 'QUEUED' | 'SENT' | 'DELIVERED' | 'READ' | 'FAILED' | 'CANCELLED';

/**
 * Status only moves forward (SENT < DELIVERED < READ); FAILED overrides until DELIVERED; a message
 * we cancelled or never sent is left alone. Returns the new state, or null for "ignore".
 */
export function nextState(current: DeliveryState, incoming: InStatus['status']): 'SENT' | 'DELIVERED' | 'READ' | 'FAILED' | null {
  if (current === 'CANCELLED' || current === 'RECEIVED') return null;
  if (incoming === 'failed') return current === 'DELIVERED' || current === 'READ' || current === 'FAILED' ? null : 'FAILED';
  const next = incoming === 'sent' ? 'SENT' : incoming === 'delivered' ? 'DELIVERED' : 'READ';
  const cur = current === 'FAILED' || current === 'QUEUED' ? 0 : RANK[current.toLowerCase() as 'sent' | 'delivered' | 'read'];
  return RANK[incoming] > cur ? next : null;
}
