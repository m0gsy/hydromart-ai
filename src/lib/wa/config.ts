/**
 * AI-10: the settings of WhatsApp number 2 (names only in the repo; the values are set on the box).
 * `WA2_ENABLED` blank or false is the hard off. Enabled but missing or malformed keys is "not ready":
 * the public routes stay 404, the CS settings screen lists `missing` (names, never values), sends are skipped.
 *
 * WA2_ACCESS_TOKEN, WA2_APP_SECRET, WA2_APP_SECRET_NEXT (rotation, optional), WA2_VERIFY_TOKEN,
 * WA2_PHONE_NUMBER_ID, WA2_WABA_ID, WA2_GRAPH_VERSION, WA2_GRAPH_URL (optional, https unless not production),
 * WA2_LEGAL_ENTITY_ID, WA2_PUBLIC_E164 (copy only, optional), WA2_PEER_MAX_AGE_SECONDS (default 180),
 * WA2_HD_FORWARD_URL (optional https URL; set = the number is shared with HD's number 1, blank = off).
 *
 * SA-1: the same reader serves a second line. `waConfig(env, 'SALES')` (number 3) reads the same
 * names under `WA3_`; all blank is off. The SALES line also refuses to be ready while its entity
 * equals number 2's (`WA2_LEGAL_ENTITY_ID`) or differs from the lead form's (`LEAD_FORM_LEGAL_ENTITY_ID`,
 * when that is set): row-level security per entity is what keeps the two lines' rows apart.
 */
export type WaLine = 'CS' | 'SALES';
export type WaConfig = {
  /** Set only on the SALES line; absent means CS (number 2), so number 2's config is unchanged. */
  line?: 'SALES';
  accessToken: string;
  appSecrets: string[];
  verifyToken: string;
  phoneNumberId: string;
  wabaId: string;
  graphVersion: string;
  graphUrl: string;
  legalEntityId: string;
  publicE164: string | null;
  peerMaxAgeSeconds: number;
  /** Number 2 only: where each signed delivery is forwarded (HD shares this number). null = not shared. */
  hdForwardUrl: string | null;
};
export type WaConfigResult = { ready: false; enabled: boolean; missing: string[] } | ({ ready: true } & WaConfig);

type Env = Record<string, string | undefined>;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SECRET = /^[!-~]{32,200}$/;
const TOKEN = /^[A-Za-z0-9_-]{20,1024}$/; // Meta's tokens are longer than our own secrets
const DIGITS = /^[0-9]{5,30}$/;
const VERSION = /^v[0-9]+\.[0-9]+$/;
const GRAPH = 'https://graph.facebook.com';

/** The line a config belongs to; CS unless it says SALES. */
export const lineOf = (cfg: { line?: 'SALES' }): WaLine => cfg.line ?? 'CS';

export function waConfig(env: Env = process.env, line: WaLine = 'CS'): WaConfigResult {
  const prefix = line === 'SALES' ? 'WA3_' : 'WA2_';
  const get = (name: string) => env[`${prefix}${name}`]?.trim() ?? '';
  const enabled = ['true', '1'].includes(get('ENABLED').toLowerCase());
  if (!enabled) return { ready: false, enabled: false, missing: [] };

  const missing: string[] = [];
  const need = (name: string, ok: (v: string) => boolean): string => {
    const v = get(name);
    if (!ok(v)) missing.push(`${prefix}${name}`);
    return v;
  };
  const accessToken = need('ACCESS_TOKEN', (v) => TOKEN.test(v));
  const appSecret = need('APP_SECRET', (v) => SECRET.test(v));
  const verifyToken = need('VERIFY_TOKEN', (v) => SECRET.test(v));
  const phoneNumberId = need('PHONE_NUMBER_ID', (v) => DIGITS.test(v));
  const wabaId = need('WABA_ID', (v) => DIGITS.test(v));
  const graphVersion = need('GRAPH_VERSION', (v) => VERSION.test(v));
  const legalEntityId = need('LEGAL_ENTITY_ID', (v) => UUID.test(v));
  const next = get('APP_SECRET_NEXT');
  if (next !== '' && !SECRET.test(next)) missing.push(`${prefix}APP_SECRET_NEXT`);

  if (line === 'SALES' && UUID.test(legalEntityId)) {
    const other = env.WA2_LEGAL_ENTITY_ID?.trim().toLowerCase();
    const form = env.LEAD_FORM_LEGAL_ENTITY_ID?.trim().toLowerCase();
    if (legalEntityId.toLowerCase() === other || (form && legalEntityId.toLowerCase() !== form)) missing.push(`${prefix}LEGAL_ENTITY_ID`);
  }

  let graphUrl = GRAPH;
  const url = get('GRAPH_URL');
  if (url !== '') {
    let origin: URL | null = null;
    try {
      origin = new URL(url);
    } catch {
      // not a URL: reported below
    }
    if (origin && (origin.protocol === 'https:' || (origin.protocol === 'http:' && env.NODE_ENV !== 'production'))) graphUrl = origin.origin;
    else missing.push(`${prefix}GRAPH_URL`);
  }

  // Shared number with HD's number 1 (CS line only): an absolute https URL, or the whole line is "not ready" (never a silent half-forward).
  let hdForwardUrl: string | null = null;
  const forward = line === 'CS' ? get('HD_FORWARD_URL') : '';
  if (forward !== '') {
    try {
      const u = new URL(forward);
      if (u.protocol === 'https:') hdForwardUrl = u.toString();
      else missing.push(`${prefix}HD_FORWARD_URL`);
    } catch {
      missing.push(`${prefix}HD_FORWARD_URL`);
    }
  }

  if (missing.length > 0) return { ready: false, enabled: true, missing };
  const age = Number(get('PEER_MAX_AGE_SECONDS'));
  return {
    ready: true,
    ...(line === 'SALES' ? { line } : {}),
    accessToken,
    appSecrets: next === '' ? [appSecret] : [appSecret, next],
    verifyToken,
    phoneNumberId,
    wabaId,
    graphVersion,
    graphUrl,
    legalEntityId: legalEntityId.toLowerCase(),
    publicE164: get('PUBLIC_E164') || null,
    peerMaxAgeSeconds: Number.isInteger(age) && age > 0 ? age : 180,
    hdForwardUrl,
  };
}
