/**
 * AI-5: what a verified delivery from hydromart-digital must look like
 * (contracts/ai-v1/events.openapi.json in hydromart-digital), and which events a workflow takes.
 *
 * Read only after the signature verified: `event`, `eventId` and `data` come from the body,
 * never from the X-Hydromart-Event or X-Hydromart-Delivery headers, which are not signed.
 * Fields this code does not know are ignored, as the contract asks of receivers.
 */

import { GROUPS } from '@/lib/access-request/target';
import { isQueue } from '@/lib/leads/queue';
// the twin of PLACE_NAME_PATTERN, kept in src/lib/leads/schema.ts (no import: schema.ts pulls in the CRM)
const PLACE_NAME = /^(?=.*\p{L})(?!.*\.[\p{L}\p{M}]{2})[\p{L}\p{M} .,'’()-]+$/u;

/** One event's envelope, as recorded at the ingress. Its `data` is read, never stored whole. */
export type HdEnvelope = {
  /** The delivery id: one per receiver endpoint, the same on its retries and replays. */
  deliveryId: string;
  event: string;
  occurredAt: Date;
  /** The dedupe key: the same on every retry, replay and producer re-send. */
  eventId: string;
};

export type ParsedDelivery =
  /** The AI web handles it itself (HANDLED_IN_APP): no n8n workflow, the ingress runs the handler on `payload`. */
  | { kind: 'handled'; envelope: HdEnvelope; payload: Record<string, string> }
  /** A workflow takes it: recorded PENDING with exactly `payload`, which is what n8n gets. */
  | { kind: 'known'; envelope: HdEnvelope; payload: Record<string, string | string[]> }
  /** A well-formed envelope no workflow takes (`unknownEvent`), or whose data breaks the
   * contract: recorded IGNORED with no data at all (so a replay is still a repeat) and answered
   * 2xx. */
  | { kind: 'ignored'; envelope: HdEnvelope; reason: string; unknownEvent: boolean }
  /** Not even an envelope: nothing to record or dedupe on. Answered 2xx all the same (the
   * producer would only send the identical body again) and reported. */
  | { kind: 'unusable'; reason: string };

/** hydromart-digital's account ids are v4: its notification route refuses any other. */
const UUID4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// RFC 3339 as the producer writes it (toISOString), with or without fractions, Z or an offset.
const DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

type Reader = (data: Record<string, unknown>, eventId: string) => Record<string, string | string[]> | string;

/**
 * Text as hydromart-digital's notification route takes it (its contracts/ai-v1/
 * notifications.openapi.json): invisible format characters dropped, control characters and runs
 * of whitespace made one space, the ends trimmed, and at most 100 characters, the route's own
 * limit. That route refuses with 400 what has nothing visible left, and n8n would then fail the
 * same event on every retry; cleaning it here first means such an event is never handed over.
 * Cleaning only ever shortens, and the route cleans again to the same result.
 */
export function oneLine(value: string, max = 100): string {
  const clean = value
    .replace(/\p{Cf}+/gu, '')
    .replace(/[\p{Cc}\s]+/gu, ' ')
    .trim();
  return Array.from(clean).slice(0, max).join('').trim();
}

/**
 * The place a lead event is written with. Staff may type anything as a city ("Bekasi 17510") and a chat may give no
 * province; hydromart-digital refuses both, and n8n would then fail the event on every retry. So what a place name
 * cannot hold is dropped, and a province with nothing left reads as the city.
 */
export function leadPlaceOf(city: string, province: string | null | undefined): { city: string; province: string } {
  const name = (raw: string): string => {
    // "Kab.Bekasi" reads as a link to PLACE_NAME: the space after the dot is given back.
    const kept = oneLine(oneLine(raw).replace(/[^\p{L}\p{M} .,'’()-]+/gu, ' ').replace(/\.(?=[\p{L}\p{M}]{2})/gu, '. '), 80);
    return PLACE_NAME.test(kept) ? kept : '';
  };
  const place = name(city) || 'kota tidak diketahui';
  return { city: place, province: name(province ?? '') || place };
}

/** The new events' ids are lowercase only (the contract's pattern is [0-9a-f-]): an uppercase one is refused. */
const LUUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const isUuid = (v: unknown): v is string => typeof v === 'string' && LUUID.test(v);
/**
 * A real calendar instant, not just the shape of one: the parts are read back and must name a day
 * that exists (2026-02-30 is refused) with an hour, minute and second in range and a plausible offset (to 15:59, which is what Postgres takes).
 * Date.parse alone would roll the 30th of February over, and Postgres would then refuse what was accepted.
 */
export function isRealDateTime(v: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(?:Z|[+-](\d{2}):(\d{2}))$/.exec(v);
  if (!m) return false;
  const [y, mo, d, h, mi, s] = m.slice(1, 7).map(Number) as [number, number, number, number, number, number];
  const day = new Date(Date.UTC(y, mo - 1, d));
  if (day.getUTCFullYear() !== y || day.getUTCMonth() !== mo - 1 || day.getUTCDate() !== d) return false;
  if (h > 23 || mi > 59 || s > 59) return false;
  // Postgres refuses a numeric offset beyond 15:59 either way.
  if (m[7] !== undefined && (Number(m[7]) > 15 || Number(m[8]) > 59)) return false;
  return !Number.isNaN(Date.parse(v));
}
const isDateTime = (v: unknown): v is string => typeof v === 'string' && DATE_TIME.test(v) && isRealDateTime(v);
/** An order status or another enum the contract says may grow: any short plain string. */
const isStatus = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z][A-Za-z0-9_]{0,49}$/.test(v);

/** The fields order.created and order.status_changed share, or why they break the contract. */
function readOrderCommon(data: Record<string, unknown>): { orderId: string; channel: string; depotId?: string } | string {
  const { orderId, depotId, channel, occurredAt } = data;
  if (!isUuid(orderId)) return 'orderId is not a UUID';
  if (depotId !== null && !isUuid(depotId)) return 'depotId is not a UUID or null';
  if (channel !== 'ONLINE' && channel !== 'WALK_IN') return 'channel is not ONLINE or WALK_IN';
  if (!isDateTime(occurredAt)) return 'occurredAt is not a date-time';
  return { orderId: orderId, channel, ...(depotId === null ? {} : { depotId: (depotId as string) }) };
}

/** The legal entity and the place a lead event carries, as hydromart-digital takes them. */
function leadPlace(data: Record<string, unknown>, base: Record<string, unknown>): Record<string, string | string[]> | string {
  if (!isUuid(base.legalEntityId)) return 'legalEntityId is not a UUID';
  const city = typeof data.city === 'string' ? oneLine(data.city) : '';
  const province = typeof data.province === 'string' ? oneLine(data.province) : '';
  if (!city || !PLACE_NAME.test(city)) return 'city is not a place name';
  if (!province || !PLACE_NAME.test(province)) return 'province is not a place name';
  return { ...(base as Record<string, string>), city, province };
}

/**
 * The closed list of events a workflow takes, each with what it reads from `data`. A reader
 * answers the payload n8n gets, or why the data breaks the contract. Only these fields travel
 * on: whatever else `data` carries stays recorded here.
 */
const READERS: Record<string, Reader> = {
  'franchise.application_submitted': (data, eventId) => {
    const { applicationId, city, province } = data;
    if (typeof applicationId !== 'string' || !UUID.test(applicationId)) return 'applicationId is not a UUID';
    if (eventId.toLowerCase() !== `franchise.application_submitted:${applicationId.toLowerCase()}`) {
      return 'eventId does not name the application';
    }
    // As the applicant typed it, never refused on length (the contract), cleaned for the route.
    const cleanCity = typeof city === 'string' ? oneLine(city) : '';
    const cleanProvince = typeof province === 'string' ? oneLine(province) : '';
    if (!cleanCity) return 'city has nothing visible';
    if (!cleanProvince) return 'province has nothing visible';
    return { applicationId: applicationId.toLowerCase(), city: cleanCity, province: cleanProvince };
  },
  // Raised by this app itself (src/lib/access-request/request.ts), not by hydromart-digital: ids
  // only, and what the route hydromart-digital offers takes.
  'ai.access_requested': (data, eventId) => {
    const { requesterAccountId, legalEntityIds, group } = data;
    if (typeof requesterAccountId !== 'string' || !UUID4.test(requesterAccountId)) return 'requesterAccountId is not a v4 UUID';
    if (!/^ai-access-request:[0-9a-f-]{36}$/i.test(eventId) || !UUID.test(eventId.slice('ai-access-request:'.length))) {
      return 'eventId does not name a request';
    }
    const payload: Record<string, string | string[]> = { requesterAccountId: requesterAccountId.toLowerCase() };
    if (typeof group === 'string' && Object.hasOwn(GROUPS, group)) payload.group = group;
    if (Array.isArray(legalEntityIds) && legalEntityIds.length > 0) {
      const ids = legalEntityIds.map((id) => (typeof id === 'string' && UUID.test(id) ? id.toLowerCase() : null));
      if (ids.length > 20 || ids.includes(null) || new Set(ids).size !== ids.length) return 'legalEntityIds are not 1 to 20 distinct UUIDs';
      payload.legalEntityIds = ids as string[];
    }
    if (!payload.group && !payload.legalEntityIds) return 'asks for neither a group nor a legal entity';
    return payload;
  },
  // Raised by this app itself (src/lib/leads): a calon mitra filled in the public form (AI-14).
  // Ids and the place only, never a name or a phone number.
  'ai.lead_submitted': (data, eventId) => {
    const { prospectId, legalEntityId } = data;
    if (!isUuid(prospectId)) return 'prospectId is not a UUID';
    if (eventId !== `ai-lead:${prospectId}`) return 'eventId does not name the lead';
    return leadPlace(data, { prospectId, legalEntityId });
  },
  // Raised by this app itself (src/lib/leads/sla.ts): a form lead waited past a first-contact limit.
  'ai.lead_overdue': (data, eventId) => {
    const { prospectId, legalEntityId, level, picAccountId } = data;
    if (!isUuid(prospectId)) return 'prospectId is not a UUID';
    if (level !== 'REMIND' && level !== 'ESCALATE') return 'level is not REMIND or ESCALATE';
    if (eventId !== `ai-lead-overdue:${prospectId}:${level}`) return 'eventId does not name the lead and its level';
    const payload = leadPlace(data, { prospectId, legalEntityId, level });
    // The queue stands in for a PIC until Sales takes the lead: it is not an account to notify.
    if (typeof payload !== 'string' && typeof picAccountId === 'string' && UUID4.test(picAccountId) && !isQueue(picAccountId)) payload.picAccountId = picAccountId.toLowerCase();
    return payload;
  },
  // Raised by this app itself (src/lib/wa/handoff.ts, AI-11): a WhatsApp customer was handed to CS. Ids only, never a number or a text.
  // The eventId is the one hydromart-digital's ai-cs-notice takes: ai-cs:<conversationId>, with :<n> for the n-th handoff of a reopened chat.
  'ai.cs_handoff': (data, eventId) => {
    const { conversationId, legalEntityId } = data;
    if (!isUuid(conversationId)) return 'conversationId is not a UUID';
    if (!isUuid(legalEntityId)) return 'legalEntityId is not a UUID';
    if (!new RegExp(`^ai-cs:${conversationId}(:[0-9]{1,6})?$`).test(eventId)) return 'eventId does not name the conversation';
    return { conversationId, legalEntityId };
  },
  // Raised by this app itself (src/lib/wa/sla.ts): a chat waited past 15 (REMIND) or 60 (ESCALATE) working minutes for CS.
  'ai.cs_overdue': (data, eventId) => {
    const { conversationId, legalEntityId, level } = data;
    if (!isUuid(conversationId)) return 'conversationId is not a UUID';
    if (!isUuid(legalEntityId)) return 'legalEntityId is not a UUID';
    if (level !== 'REMIND' && level !== 'ESCALATE') return 'level is not REMIND or ESCALATE';
    if (!new RegExp(`^ai-cs-overdue:${conversationId}:${level}(:[0-9]{1,6})?$`).test(eventId)) return 'eventId does not name the conversation and its level';
    return { conversationId, legalEntityId, level };
  },
  // Raised by this app itself (src/lib/agents/notice.ts): an agent was stopped, hit its cap,
  // raised a flag or has posts or ad variants ready. Ids and a kind only; hydromart-digital writes the words.
  'ai.agent_notice': (data, eventId) => {
    const { agentId, agentName, kind, bossRole } = data;
    if (!/^ai-agent-notice:[A-Za-z0-9:._-]{1,80}$/.test(eventId)) return 'eventId does not name an agent notice';
    if (typeof agentId !== 'string' || !/^[a-z][a-z0-9-]{1,39}$/.test(agentId)) return 'agentId is not an agent id';
    if (typeof agentName !== 'string' || !/^[A-Za-z0-9 ]{1,40}$/.test(agentName)) return 'agentName is not letters, digits and spaces';
    if (typeof kind !== 'string' || !['FLAG', 'CAP_REACHED', 'STOPPED', 'STOPPED_ALL', 'CONTENT_READY', 'AD_READY'].includes(kind)) return 'kind is not a notice kind';
    const payload: Record<string, string> = { agentId, agentName, kind };
    if (bossRole !== undefined) {
      if (typeof bossRole !== 'string' || !/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(bossRole)) return 'bossRole is not a role key';
      payload.bossRole = bossRole;
    }
    return payload;
  },
  // HD-17 part B (events.openapi.json). Order statuses are plain strings (the list may grow) and
  // events may arrive out of order, so nothing here asks what status an order "should" be in.
  'order.created': (data, eventId) => {
    const common = readOrderCommon(data);
    if (typeof common === 'string') return common;
    if (eventId !== `order.created:${common.orderId}`) return 'eventId does not name the order';
    if (!isStatus(data.status)) return 'status is not a status';
    return { ...common, status: data.status };
  },
  'order.status_changed': (data, eventId) => {
    const common = readOrderCommon(data);
    if (typeof common === 'string') return common;
    const m = /^order\.status_changed:([0-9a-f-]{36}):([0-9a-f-]{36})$/i.exec(eventId);
    if (!m || m[1] !== common.orderId || !LUUID.test(m[2]!)) return 'eventId does not name the order and its transition';
    const { status, from, to } = data;
    if (!isStatus(from) || !isStatus(to) || !isStatus(status)) return 'from, to or status is not a status';
    if (status !== to) return 'status is not the same as to';
    return { ...common, status, from, to, transitionId: m[2]! };
  },
  // CRM (contract section 4): HQ activated the depot a calon mitra was drafted for. Ids and the
  // depot code only, no personal data. Handled in the app (crm_mark_onboarded), no workflow.
  'depot.onboarded': (data, eventId) => {
    const { depotId, depotCode, prospectId, legacyApplicationId, occurredAt } = data;
    if (!isUuid(depotId)) return 'depotId is not a UUID';
    if (!isUuid(prospectId)) return 'prospectId is not a UUID';
    if (legacyApplicationId !== null && legacyApplicationId !== undefined && !isUuid(legacyApplicationId)) return 'legacyApplicationId is not a UUID or null';
    if (eventId !== `depot.onboarded:${depotId}`) return 'eventId does not name the depot';
    if (typeof depotCode !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/.test(depotCode)) return 'depotCode is not a depot code';
    if (!isDateTime(occurredAt)) return 'occurredAt is not a date-time';
    return { depotId, depotCode, prospectId, occurredAt };
  },
  'stock.low': (data, eventId) => {
    const { depotId, itemId, itemType, productId, onHand, reorderPoint, unit, occurredAt } = data;
    if (!isUuid(depotId)) return 'depotId is not a UUID';
    if (!isUuid(itemId)) return 'itemId is not a UUID';
    const m = /^stock\.low:([0-9a-f-]{36}):([0-9a-f-]{36}):(\d{4}-\d{2}-\d{2})$/i.exec(eventId);
    if (!m || m[1] !== depotId || m[2] !== itemId) {
      return 'eventId does not name the depot and the item';
    }
    const day = m[3]!;
    if (Number.isNaN(Date.parse(`${day}T00:00:00Z`)) || new Date(`${day}T00:00:00Z`).toISOString().slice(0, 10) !== day) {
      return 'eventId date is not a calendar date';
    }
    if (!isStatus(itemType)) return 'itemType is not text';
    if (productId !== null && !isUuid(productId)) return 'productId is not a UUID or null';
    if (!Number.isInteger(onHand)) return 'onHand is not an integer';
    if (!Number.isInteger(reorderPoint) || (reorderPoint as number) < 1) return 'reorderPoint is not an integer of at least 1';
    if (!isStatus(unit)) return 'unit is not text';
    if (!isDateTime(occurredAt)) return 'occurredAt is not a date-time';
    const payload: Record<string, string> = {
      depotId,
      itemId,
      itemType,
      onHand: String(onHand),
      reorderPoint: String(reorderPoint),
      unit,
      day,
    };
    if (productId !== null) payload.productId = productId as string;
    return payload;
  },
  // HD-14 (events.openapi.json): a depot's quality hold started or ended. The app keeps the state
  // (ALSO_HANDLED_IN_APP) and n8n tells staff. The reason and note never leave hydromart.
  'depot.quality_hold_changed': (data, eventId) => {
    const { depotId, status, changedAt } = data;
    if (!isUuid(depotId)) return 'depotId is not a UUID';
    if (status !== 'ACTIVE' && status !== 'ENDED') return 'status is not ACTIVE or ENDED';
    if (!isDateTime(changedAt)) return 'changedAt is not a date-time';
    const m = /^depot\.quality_hold_changed:([0-9a-f-]{36}):(ACTIVE|ENDED)$/.exec(eventId);
    if (!m || !LUUID.test(m[1]!) || m[2] !== status) return 'eventId does not name a hold and the same status';
    return { depotId, status, changedAt };
  },
};

/**
 * Events whose data is read and checked above but that no n8n workflow takes yet (HD-17 part B).
 * They are recorded IGNORED with no data, answered 2xx and never handed to n8n, so a missing
 * webhook (a 404) can neither retry them for ever nor raise an alarm. Adding a workflow for one
 * means deleting it here: workflows.test.ts fails until the two agree.
 */
const RECORD_ONLY: readonly string[] = ['order.created', 'order.status_changed', 'stock.low'];

/**
 * Events the AI web acts on itself, in the ingress (src/lib/events/ingress.ts), with no n8n workflow.
 * The handler is idempotent and runs before the event is recorded, so a failure is a 503 the
 * producer retries.
 */
export const HANDLED_IN_APP: readonly string[] = ['depot.onboarded'];

/**
 * Events n8n takes AND the ingress applies itself first (src/lib/events/ingress.ts), with the
 * same idempotent, 503-on-failure handler as HANDLED_IN_APP. They are recorded PENDING and forwarded.
 */
export const ALSO_HANDLED_IN_APP: readonly string[] = ['depot.quality_hold_changed'];

/** The events n8n has a workflow for; its webhook is `hd/<event>` (n8n/workflows). */
export const KNOWN_EVENTS: readonly string[] = Object.keys(READERS).filter((e) => !RECORD_ONLY.includes(e) && !HANDLED_IN_APP.includes(e));

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Events this app raises itself (src/lib/access-request/request.ts). They are never taken from
 * hydromart-digital's signed deliveries, which would skip the limits the AI web puts on them.
 */
const INTERNAL_ONLY: readonly string[] = ['ai.access_requested', 'ai.agent_notice', 'ai.lead_submitted', 'ai.lead_overdue', 'ai.cs_handoff', 'ai.cs_overdue'];

/** Reads a verified body. `from`: the signed ingress, or this app's own outbox (never throws either way). */
export function parseDelivery(rawBody: string, from: 'ingress' | 'internal' = 'ingress'): ParsedDelivery {
  let body: unknown;
  try {
    body = JSON.parse(rawBody);
  } catch {
    return { kind: 'unusable', reason: 'body is not JSON' };
  }
  if (!isObject(body)) return { kind: 'unusable', reason: 'body is not a JSON object' };
  const { id, event, occurredAt, eventId, data } = body;
  if (typeof id !== 'string' || !UUID.test(id)) return { kind: 'unusable', reason: 'id is not a UUID' };
  if (typeof event !== 'string' || !/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/.test(event) || event.length > 100) {
    return { kind: 'unusable', reason: 'event is not an event name' };
  }
  if (typeof eventId !== 'string' || eventId.length === 0 || eventId.length > 200) {
    return { kind: 'unusable', reason: 'eventId is missing or too long' };
  }
  if (typeof occurredAt !== 'string' || !DATE_TIME.test(occurredAt) || !isRealDateTime(occurredAt)) {
    return { kind: 'unusable', reason: 'occurredAt is not a date-time' };
  }
  if (!isObject(data)) return { kind: 'unusable', reason: 'data is not an object' };

  const envelope: HdEnvelope = { deliveryId: id.toLowerCase(), event, occurredAt: new Date(occurredAt), eventId };
  if (from === 'ingress' && INTERNAL_ONLY.includes(event)) {
    return { kind: 'ignored', envelope, reason: 'this event is raised by the AI web itself, not by hydromart-digital', unknownEvent: false };
  }
  const read = Object.prototype.hasOwnProperty.call(READERS, event) ? READERS[event] : undefined;
  if (!read) return { kind: 'ignored', envelope, reason: 'no workflow takes this event', unknownEvent: true };
  const payload = read(data, eventId);
  if (typeof payload === 'string') {
    return { kind: 'ignored', envelope, reason: `data breaks the contract: ${payload}`, unknownEvent: false };
  }
  if (HANDLED_IN_APP.includes(event)) return { kind: 'handled', envelope, payload: payload as Record<string, string> };
  if (RECORD_ONLY.includes(event)) {
    return { kind: 'ignored', envelope, reason: 'no workflow takes this event yet', unknownEvent: true };
  }
  return { kind: 'known', envelope, payload };
}
