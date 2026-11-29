/**
 * AI-20: the switches of the Google Business Profile agent (Reputasi). Names only in the repo; values are set on
 * the box. All blank = off: no token is asked for and Google is never called. `missing` lists NAMES, never values.
 * Not env: gbp_state.paused (starts true), gbp_locations.active, the kill switch `agent:reputasi`.
 */
type Env = Record<string, string | undefined>;
export type GbpConfig = {
  /** GBP_ENABLED is true or 1. */
  enabled: boolean;
  /** Enabled and every key is set. */
  ready: boolean;
  /** The key names still blank while enabled. Empty when off. */
  missing: string[];
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  accountId: string;
};

const KEYS = ['GBP_CLIENT_ID', 'GBP_CLIENT_SECRET', 'GBP_REFRESH_TOKEN', 'GBP_ACCOUNT_ID'] as const;
const on = (v: string | undefined) => ['true', '1'].includes((v ?? '').trim().toLowerCase());

export function gbpConfig(env: Env = process.env): GbpConfig {
  const v = (name: string) => env[name]?.trim() ?? '';
  const enabled = on(env.GBP_ENABLED);
  const missing = enabled ? KEYS.filter((k) => v(k) === '') : [];
  return {
    enabled,
    ready: enabled && missing.length === 0,
    missing: [...missing],
    clientId: v('GBP_CLIENT_ID'),
    clientSecret: v('GBP_CLIENT_SECRET'),
    refreshToken: v('GBP_REFRESH_TOKEN'),
    accountId: v('GBP_ACCOUNT_ID'),
  };
}
