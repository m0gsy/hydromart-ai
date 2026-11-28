/**
 * SA-4: the settings of the Meta Lead Ads intake (names only in the repo; values are set on the box).
 * META_LEADS_ENABLED blank or false is the hard off; enabled with a missing or malformed key is
 * "not ready": the route answers 404, the sweep does nothing, `missing` names the keys (never values).
 *
 * META_LEADS_APP_SECRET (+ _NEXT for a rotation), META_LEADS_VERIFY_TOKEN, META_LEADS_PAGE_ID,
 * META_LEADS_PAGE_TOKEN, META_LEADS_GRAPH_VERSION, META_LEADS_GRAPH_URL (optional: staging mock, https
 * unless not production), META_LEADS_LEGAL_ENTITY_ID (the lead form's entity), and
 * META_LEADS_FORM_IDS: comma separated `formId=consentVersion`. A form is allowed only while the
 * version the owner confirmed equals the pinned LEADADS_CONSENT_VERSION, so a changed disclaimer
 * stops every form until the owner confirms it again.
 */
import { LEADADS_CONSENT_VERSION } from './consent-text';

export type MetaLeadsConfig = {
  appSecrets: string[];
  verifyToken: string;
  pageId: string;
  pageToken: string;
  graphVersion: string;
  graphUrl: string;
  legalEntityId: string;
  /** form id -> the disclaimer version the owner confirmed. */
  forms: Map<string, string>;
};
export type MetaLeadsConfigResult = { ready: false; enabled: boolean; missing: string[] } | ({ ready: true } & MetaLeadsConfig);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SECRET = /^[!-~]{32,200}$/;
const TOKEN = /^[A-Za-z0-9_-]{20,1024}$/;
const DIGITS = /^[0-9]{5,30}$/;
const VERSION = /^v[0-9]+\.[0-9]+$/;
const FORM_ENTRY = /^([0-9]{5,30})=([0-9]{4}-[0-9]{2}-[0-9]{2})$/;
const GRAPH = 'https://graph.facebook.com';

export function metaLeadsConfig(env: Record<string, string | undefined> = process.env): MetaLeadsConfigResult {
  const get = (name: string) => env[`META_LEADS_${name}`]?.trim() ?? '';
  if (!['true', '1'].includes(get('ENABLED').toLowerCase())) return { ready: false, enabled: false, missing: [] };
  const missing: string[] = [];
  const need = (name: string, ok: (v: string) => boolean): string => {
    const v = get(name);
    if (!ok(v)) missing.push(`META_LEADS_${name}`);
    return v;
  };
  const appSecret = need('APP_SECRET', (v) => SECRET.test(v));
  const verifyToken = need('VERIFY_TOKEN', (v) => SECRET.test(v));
  const pageId = need('PAGE_ID', (v) => DIGITS.test(v));
  const pageToken = need('PAGE_TOKEN', (v) => TOKEN.test(v));
  const graphVersion = need('GRAPH_VERSION', (v) => VERSION.test(v));
  const legalEntityId = need('LEGAL_ENTITY_ID', (v) => UUID.test(v));
  // The leads belong to the lead form's entity (the franchisor), when that is set.
  const form = env.LEAD_FORM_LEGAL_ENTITY_ID?.trim().toLowerCase();
  if (UUID.test(legalEntityId) && form && legalEntityId.toLowerCase() !== form) missing.push('META_LEADS_LEGAL_ENTITY_ID');
  const next = get('APP_SECRET_NEXT');
  if (next !== '' && !SECRET.test(next)) missing.push('META_LEADS_APP_SECRET_NEXT');
  const forms = new Map<string, string>();
  const entries = get('FORM_IDS').split(',').map((s) => s.trim()).filter(Boolean);
  let formsOk = entries.length > 0;
  for (const entry of entries) {
    const m = FORM_ENTRY.exec(entry);
    if (m) forms.set(m[1]!, m[2]!);
    else formsOk = false;
  }
  if (!formsOk) missing.push('META_LEADS_FORM_IDS');
  let graphUrl = GRAPH;
  const custom = get('GRAPH_URL');
  if (custom !== '') {
    try {
      const u = new URL(custom);
      if (u.protocol !== 'https:' && (u.protocol !== 'http:' || env.NODE_ENV === 'production')) throw new Error('scheme');
      graphUrl = u.origin;
    } catch {
      missing.push('META_LEADS_GRAPH_URL');
    }
  }
  if (missing.length > 0) return { ready: false, enabled: true, missing };
  return {
    ready: true,
    appSecrets: [appSecret, ...(next ? [next] : [])],
    verifyToken,
    pageId,
    pageToken,
    graphVersion,
    graphUrl,
    legalEntityId: legalEntityId.toLowerCase(),
    forms,
  };
}

/** Allowed only when the owner confirmed the disclaimer version that is pinned now. */
export const formAllowed = (cfg: Pick<MetaLeadsConfig, 'forms'>, formId: string): boolean => cfg.forms.get(formId) === LEADADS_CONSENT_VERSION;
