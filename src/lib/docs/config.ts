/**
 * AI-24: the switches of the document packages (quote, proposal, later invoice and upsell). Names only in the repo;
 * values are set on the box. Blank is off. DOC_LINKS_MODE=on needs DOC_LINK_SECRET of 32+ characters (and a valid
 * DOC_LINK_SECRET_NEXT when set): without it the links are "not ready" and `missing` lists the NAMES, never values.
 */
type Env = Record<string, string | undefined>;
export type DocsConfig = {
  /** QUOTES_ENABLED: the staff pages and the create/send actions. */
  quotes: boolean;
  /** DOC_LINKS_MODE=on AND the secret is good: a link may be issued and served (AI-24b). */
  links: boolean;
  /** The names that keep DOC_LINKS_MODE=on from being ready. Empty when the mode is off. */
  missing: string[];
  quoteWa: boolean;
  invoices: boolean;
  invoiceReminders: boolean;
  partnerReminders: boolean;
  upsell: boolean;
};

const SECRET = /^[!-~]{32,200}$/;
const on = (v: string | undefined) => ['true', '1'].includes((v ?? '').trim().toLowerCase());

export function docsConfig(env: Env = process.env): DocsConfig {
  const missing: string[] = [];
  const linksOn = (env.DOC_LINKS_MODE ?? '').trim().toLowerCase() === 'on';
  if (linksOn) {
    if (!SECRET.test(env.DOC_LINK_SECRET?.trim() ?? '')) missing.push('DOC_LINK_SECRET');
    const next = env.DOC_LINK_SECRET_NEXT?.trim() ?? '';
    if (next !== '' && !SECRET.test(next)) missing.push('DOC_LINK_SECRET_NEXT');
  }
  const quotes = on(env.QUOTES_ENABLED);
  return {
    quotes,
    links: linksOn && missing.length === 0,
    missing,
    quoteWa: quotes && on(env.QUOTE_WA_ENABLED) && on(env.WA3_ENABLED),
    invoices: on(env.INVOICES_ENABLED),
    invoiceReminders: on(env.INVOICES_ENABLED) && on(env.INVOICE_REMINDERS_ENABLED),
    partnerReminders: on(env.PARTNER_REMINDERS_ENABLED),
    upsell: quotes && on(env.UPSELL_ENABLED) && linksOn,
  };
}

/** The one question the staff pages and actions ask. */
export const quotesEnabled = (env: Env = process.env): boolean => docsConfig(env).quotes;

/** AI-25a: the account register (and later the invoices) follow INVOICES_ENABLED. */
export const invoicesEnabled = (env: Env = process.env): boolean => docsConfig(env).invoices;
