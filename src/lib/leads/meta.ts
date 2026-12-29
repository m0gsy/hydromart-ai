import type { PrismaClient } from '@/generated/prisma/client';
import { sendAlarm } from '@/lib/alarm';
import { isAgentStopped } from '@/lib/agents/stopped';
import type { Attribution } from '@/lib/attribution/record';
import { attributionOn } from '@/lib/attribution/rules';
import { CAPITAL, OWNERSHIP, START_PLAN } from '@/lib/crm/labels';
import { toE164 } from '@/lib/crm/phone';
import { withLegalEntities } from '@/lib/legal-entity-scope';
import { AlarmThrottle } from '@/lib/n8n-failure';
import { LEADADS_CONSENT_SOURCE, LEADADS_CONSENT_VERSION } from './consent-text';
import { createIntake, type IntakeVia } from './intake';
import { formAllowed, type MetaLeadsConfig } from './meta-config';
import { nameOk, placeOk, SRC_CODE, type LeadInput } from './schema';

/**
 * SA-4: Meta Lead Ads intake. The webhook only STORES ids (`storeLeads`); `processLead` (run right
 * after the 200 and by the 30-second tick) fetches the lead from the Graph API with the PAGE token,
 * maps it into the same `createIntake` as the public form (shared queue, dedupe, consent per number,
 * `ai.lead_submitted`), and keeps nothing of the lead but the prospect. A Lead Ads lead is NEVER
 * messaged: nothing in this file can send.
 */
export type MetaDeps = { db: PrismaClient; cfg: MetaLeadsConfig; now?: () => Date; fetchImpl?: typeof fetch };
export type InLead = { leadgenId: string; pageId: string; formId: string; adId: string | null };

const TIMEOUT_MS = 10_000;
const MAX_TRIES = 5;
const LEASE_SECONDS = 120;
const MAX_ANSWER = 64 * 1024;
const AUTH_BACKOFF_MS = 30 * 60_000;
const ID = /^[0-9]{1,30}$/;
const alarms = new AlarmThrottle(60 * 60_000);

const idOf = (v: unknown): string | null => (typeof v === 'string' || typeof v === 'number' ? (ID.test(String(v)) ? String(v) : null) : null);

/** The leadgen items of a signed page webhook that belong to our page. Anything else is ignored. */
export function parseLeadgen(body: unknown, pageId: string): InLead[] {
  const out: InLead[] = [];
  const o = body as { object?: unknown; entry?: unknown };
  if (o?.object !== 'page' || !Array.isArray(o.entry)) return out;
  for (const entry of o.entry as { changes?: unknown }[]) {
    if (!Array.isArray(entry?.changes)) continue;
    for (const change of entry.changes as { field?: unknown; value?: Record<string, unknown> }[]) {
      if (change?.field !== 'leadgen' || typeof change.value !== 'object' || change.value === null) continue;
      const v = change.value;
      const leadgenId = idOf(v.leadgen_id);
      const formId = idOf(v.form_id);
      if (!leadgenId || !formId || idOf(v.page_id) !== pageId) continue;
      out.push({ leadgenId, pageId, formId, adId: idOf(v.ad_id) });
    }
  }
  return out;
}

/** Dedupe by leadgen_id (Meta retries are free). Returns the ids that are new. Throws on a storage error so the webhook answers 500. */
export async function storeLeads(db: PrismaClient, cfg: MetaLeadsConfig, leads: InLead[]): Promise<string[]> {
  if (leads.length === 0) return [];
  return withLegalEntities(db, [cfg.legalEntityId], async (tx) => {
    const fresh: string[] = [];
    for (const l of leads) {
      const { count } = await tx.metaLead.createMany({
        data: [{ leadgenId: l.leadgenId, legalEntityId: cfg.legalEntityId, pageId: l.pageId, formId: l.formId, adId: l.adId }],
        skipDuplicates: true,
      });
      if (count === 1) fresh.push(l.leadgenId);
    }
    return fresh;
  });
}

// ---- the Graph API --------------------------------------------------------------------------

export type Fetched = { ok: true; fields: Record<string, string>; campaign: string | null; formId: string | null } | { ok: false; kind: 'retry' | 'auth' | 'permanent'; why: string };

/** The page token goes in a header, never the URL; redirects are not followed; nothing but a status goes to a log. */
export async function fetchLead(cfg: Pick<MetaLeadsConfig, 'pageToken' | 'graphUrl' | 'graphVersion'>, leadgenId: string, fetchImpl: typeof fetch = fetch): Promise<Fetched> {
  if (!ID.test(leadgenId)) return { ok: false, kind: 'permanent', why: 'ID' };
  try {
    const res = await fetchImpl(`${cfg.graphUrl}/${cfg.graphVersion}/${leadgenId}?fields=field_data,campaign_name,form_id`, {
      method: 'GET',
      headers: { authorization: `Bearer ${cfg.pageToken}` },
      redirect: 'manual',
      cache: 'no-store',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (res.status === 401 || res.status === 403) return { ok: false, kind: 'auth', why: `HTTP_${res.status}` };
    if (res.status === 429 || res.status >= 500 || res.status === 408 || (res.status >= 300 && res.status < 400)) return { ok: false, kind: 'retry', why: `HTTP_${res.status}` };
    if (!res.ok) return { ok: false, kind: 'permanent', why: `HTTP_${res.status}` };
    const text = await res.text();
    if (text.length > MAX_ANSWER) return { ok: false, kind: 'permanent', why: 'ANSWER_SIZE' };
    let json: { field_data?: unknown; campaign_name?: unknown; form_id?: unknown } | null = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
    if (!json || !Array.isArray(json.field_data)) return { ok: false, kind: 'retry', why: 'ANSWER' };
    const fields: Record<string, string> = {};
    for (const f of json.field_data as { name?: unknown; values?: unknown }[]) {
      const first = Array.isArray(f?.values) ? f.values[0] : undefined;
      if (typeof f?.name === 'string' && typeof first === 'string') fields[f.name.toLowerCase()] = first.trim();
    }
    return { ok: true, fields, campaign: typeof json.campaign_name === 'string' ? json.campaign_name : null, formId: idOf(json.form_id) };
  } catch (error) {
    return { ok: false, kind: 'retry', why: (error as Error)?.name || 'ERROR' };
  }
}

// ---- mapping --------------------------------------------------------------------------------

const slug = (campaign: string | null): string | null => {
  const s = (campaign ?? '').toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');
  return SRC_CODE.test(s) ? s : null;
};
const pickEnum = <T extends string>(table: Record<string, string>, v: string | undefined, fallback: T): T => {
  const key = (v ?? '').trim().toUpperCase();
  return Object.hasOwn(table, key) ? (key as T) : fallback;
};

/** Question keys: full_name, phone_number, city, province (optional), capital / location / start_plan (optional, an enum name; unknown -> UNKNOWN). An unknown key is ignored, never guessed. */
export function mapLead(fields: Record<string, string>, campaign: string | null, formId: string): { ok: true; input: LeadInput } | { ok: false; reason: string } {
  const fullName = fields.full_name ?? '';
  if (!nameOk(fullName)) return { ok: false, reason: 'NAME_INVALID' };
  const phone = toE164(fields.phone_number ?? '');
  if (!phone) return { ok: false, reason: 'PHONE_INVALID' };
  const city = fields.city ?? '';
  if (!placeOk(city)) return { ok: false, reason: 'CITY_INVALID' };
  const province = fields.province ?? '';
  return {
    ok: true,
    input: {
      fullName,
      phone,
      city,
      province: placeOk(province) ? province : '',
      capitalRange: pickEnum(CAPITAL, fields.capital, 'UNKNOWN'),
      locationOwnership: pickEnum(OWNERSHIP, fields.location, 'UNKNOWN'),
      startPlan: pickEnum(START_PLAN, fields.start_plan, 'UNDECIDED'),
      src: slug(campaign) ?? `meta-${formId}`,
    },
  };
}

const viaOf = (src: string | null): IntakeVia => ({
  source: 'LEAD_ADS',
  consent: { source: LEADADS_CONSENT_SOURCE, version: LEADADS_CONSENT_VERSION },
  formConsentVersion: LEADADS_CONSENT_VERSION,
  createNote: `iklan Meta${src ? `; kode: ${src}` : ''}`,
  repeatNote: 'iklan Meta dikirim lagi',
});

// ---- the worker -----------------------------------------------------------------------------

type Claimed = { leadgen_id: string; form_id: string; ad_id: string | null; attempts: number };
const backoffMs = (attempts: number) => Math.min(attempts * attempts * 60_000, 3_600_000);

async function alarm(key: string, text: string): Promise<void> {
  if (alarms.admit(key) !== null) await sendAlarm(`Lead Ads: ${text}`).catch(() => undefined);
}

/** Works one stored lead. SKIPPED when another worker holds the lease or it is already settled. */
export async function processLead(deps: MetaDeps, leadgenId: string): Promise<'DONE' | 'RETRY' | 'SKIPPED'> {
  const { db, cfg } = deps;
  // Penerima Lead stopped by a person (/tim-ai): the lead waits as PENDING, untouched, and is fetched once it is on again.
  if (await isAgentStopped(db, 'penerima-lead')) return 'SKIPPED';
  const now = deps.now?.() ?? new Date();
  const scope = <T>(work: (tx: Parameters<Parameters<typeof withLegalEntities>[2]>[0]) => Promise<T>) => withLegalEntities(db, [cfg.legalEntityId], work);
  const claimed = await scope(async (tx) => {
    const rows = await tx.$queryRaw<Claimed[]>`
      UPDATE "meta_leads" SET "claimed_at" = now(), "attempts" = "attempts" + 1, "updated_at" = now()
      WHERE "leadgen_id" = ${leadgenId} AND "state" = 'PENDING' AND "next_try_at" <= now()
        AND ("claimed_at" IS NULL OR "claimed_at" < now() - make_interval(secs => ${LEASE_SECONDS}))
      RETURNING "leadgen_id", "form_id", "ad_id", "attempts"`;
    return rows[0] ?? null;
  });
  if (!claimed) return 'SKIPPED';

  const settle = (state: 'CREATED' | 'DUPLICATE' | 'REJECTED' | 'FAILED', reason: string | null, prospectId: string | null = null) =>
    scope((tx) => tx.metaLead.update({ where: { leadgenId }, data: { state, rejectReason: reason, prospectId, claimedAt: null, updatedAt: now } }));
  const retry = async (why: string): Promise<'DONE' | 'RETRY'> => {
    // Tries alone, never age: a lead that waited for days (the agent stopped, the page token refused) still gets all of them.
    if (claimed.attempts >= MAX_TRIES) {
      await settle('FAILED', why.slice(0, 40));
      await alarm('failed', 'a Meta lead could not be fetched and was given up');
      return 'DONE';
    }
    await scope((tx) => tx.metaLead.update({ where: { leadgenId }, data: { claimedAt: null, nextTryAt: new Date(now.getTime() + backoffMs(claimed.attempts)), updatedAt: now } }));
    return 'RETRY';
  };

  if (!formAllowed(cfg, claimed.form_id)) {
    await settle('REJECTED', 'FORM_NOT_ALLOWED');
    return 'DONE';
  }
  const got = await fetchLead(cfg, leadgenId, deps.fetchImpl);
  if (!got.ok) {
    if (got.kind === 'permanent') {
      await settle('FAILED', got.why);
      return 'DONE';
    }
    if (got.kind === 'auth') {
      // A revoked or expired page token is ours to fix: the lead keeps waiting (no attempt used); only the 90 day purge ends it.
      await alarm('auth', `Meta refused the page token (${got.why}); Lead Ads leads are waiting`);
      await scope((tx) => tx.metaLead.update({ where: { leadgenId }, data: { claimedAt: null, attempts: { decrement: 1 }, nextTryAt: new Date(now.getTime() + AUTH_BACKOFF_MS), updatedAt: now } }));
      return 'RETRY';
    }
    return retry(got.why);
  }
  if (got.formId !== claimed.form_id) {
    await settle('REJECTED', 'FORM_MISMATCH');
    return 'DONE';
  }
  const mapped = mapLead(got.fields, got.campaign, claimed.form_id);
  if (!mapped.ok) {
    await settle('REJECTED', mapped.reason);
    return 'DONE';
  }
  try {
    // AI-17: the campaign name (the slug in `src`) and the ad ids, first-touch; only while ATTRIBUTION_ENABLED is set.
    const attribution: Attribution | undefined = attributionOn() ? { channel: 'LEAD_ADS', srcCode: mapped.input.src, metaFormId: claimed.form_id, metaAdId: claimed.ad_id ?? null } : undefined;
    const r = await createIntake(db, cfg.legalEntityId, mapped.input, now, { ...viaOf(mapped.input.src), ...(attribution ? { attribution } : {}) });
    await settle(r.status === 'created' ? 'CREATED' : 'DUPLICATE', null, r.prospectId);
    return 'DONE';
  } catch (error) {
    console.error('meta leads: intake failed', (error as Error)?.name);
    return retry('INTAKE');
  }
}

/** The tick's work: every due lead, oldest first, a few at a time. */
export async function processDue(deps: MetaDeps, limit = 20): Promise<number> {
  const { db, cfg } = deps;
  const due = deps.now?.() ?? new Date();
  const ids = await withLegalEntities(db, [cfg.legalEntityId], (tx) =>
    tx.metaLead.findMany({ where: { state: 'PENDING', nextTryAt: { lte: due } }, orderBy: { createdAt: 'asc' }, take: limit, select: { leadgenId: true } }),
  );
  let done = 0;
  for (const { leadgenId } of ids) if ((await processLead(deps, leadgenId)) === 'DONE') done += 1;
  return done;
}
