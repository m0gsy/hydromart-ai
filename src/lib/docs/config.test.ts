import { describe, expect, it } from 'vitest';

import { docsConfig, quotesEnabled } from './config';

const SECRET = 'x'.repeat(40);

describe('docsConfig', () => {
  it('is all off when blank', () => {
    expect(docsConfig({})).toEqual({ quotes: false, links: false, missing: [], quoteWa: false, invoices: false, invoiceReminders: false, partnerReminders: false, upsell: false });
    expect(quotesEnabled({})).toBe(false);
  });
  it('turns the quotes on by QUOTES_ENABLED only', () => {
    expect(quotesEnabled({ QUOTES_ENABLED: 'true' })).toBe(true);
    expect(quotesEnabled({ QUOTES_ENABLED: '1' })).toBe(true);
    expect(quotesEnabled({ QUOTES_ENABLED: 'yes' })).toBe(false);
  });
  it('is "not ready" with the names when links are on without a good secret', () => {
    expect(docsConfig({ DOC_LINKS_MODE: 'on' })).toMatchObject({ links: false, missing: ['DOC_LINK_SECRET'] });
    expect(docsConfig({ DOC_LINKS_MODE: 'on', DOC_LINK_SECRET: 'short' }).missing).toEqual(['DOC_LINK_SECRET']);
    expect(docsConfig({ DOC_LINKS_MODE: 'on', DOC_LINK_SECRET: SECRET, DOC_LINK_SECRET_NEXT: 'bad' })).toMatchObject({ links: false, missing: ['DOC_LINK_SECRET_NEXT'] });
    expect(docsConfig({ DOC_LINKS_MODE: 'on', DOC_LINK_SECRET: SECRET })).toMatchObject({ links: true, missing: [] });
    expect(docsConfig({ DOC_LINK_SECRET: SECRET })).toMatchObject({ links: false, missing: [] });
  });
  it('needs INVOICES_ENABLED as well for the invoice reminders', () => {
    expect(docsConfig({ INVOICE_REMINDERS_ENABLED: 'true' }).invoiceReminders).toBe(false);
    expect(docsConfig({ INVOICES_ENABLED: 'true' }).invoiceReminders).toBe(false);
    expect(docsConfig({ INVOICES_ENABLED: 'true', INVOICE_REMINDERS_ENABLED: 'true' }).invoiceReminders).toBe(true);
  });
  it('needs the quotes (and WA3) for the WhatsApp button, and the links for the upsell', () => {
    expect(docsConfig({ QUOTE_WA_ENABLED: 'true', WA3_ENABLED: 'true' }).quoteWa).toBe(false);
    expect(docsConfig({ QUOTES_ENABLED: 'true', QUOTE_WA_ENABLED: 'true' }).quoteWa).toBe(false);
    expect(docsConfig({ QUOTES_ENABLED: 'true', QUOTE_WA_ENABLED: 'true', WA3_ENABLED: 'true' }).quoteWa).toBe(true);
    expect(docsConfig({ QUOTES_ENABLED: 'true', UPSELL_ENABLED: 'true' }).upsell).toBe(false);
    expect(docsConfig({ QUOTES_ENABLED: 'true', UPSELL_ENABLED: 'true', DOC_LINKS_MODE: 'on', DOC_LINK_SECRET: SECRET }).upsell).toBe(true);
  });
});
