// AI-15: the one switch of the public site. Merged code is OFF: with SITE_MODE blank (or anything else) every
// /situs handler answers 404, so the staff container serves no site. `preview` shows the newest version of each
// page, noindex, for the staging password; `live` is the site service (only the LIVE versions, indexable only
// when SITE_INDEXABLE=1).
export type SiteMode = 'off' | 'preview' | 'live';
type Env = Record<string, string | undefined>;

export const siteMode = (env: Env = process.env): SiteMode => (env.SITE_MODE === 'preview' || env.SITE_MODE === 'live' ? env.SITE_MODE : 'off');

export const siteIndexable = (env: Env = process.env): boolean => siteMode(env) === 'live' && env.SITE_INDEXABLE === '1';

/** Where the pages are reached: the production host rewrites "/" to "/situs", the preview is under /situs itself. */
export const basePath = (mode: SiteMode): string => (mode === 'live' ? '' : '/situs');

/** The public origin for canonical links, never the request host; null when unset or not a web address. */
export function siteUrl(env: Env = process.env): string | null {
  try {
    const u = new URL(env.SITE_URL ?? '');
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.origin : null;
  } catch {
    return null;
  }
}
