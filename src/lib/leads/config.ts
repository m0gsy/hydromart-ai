/**
 * AI-14: the settings of the public lead form (README, "Formulir publik"). Blank means closed:
 * the route answers 503 and the page says "Formulir belum dibuka". Nothing here has a default.
 *
 * - LEAD_FORM_LEGAL_ENTITY_ID: the legal entity the leads belong to (the franchisor).
 * - LEAD_FORM_SECRET: signs the form token (32 to 200 printable characters, like HD_EVENT_SECRET).
 * - LEAD_FORM_WA_NUMBER: Sales' public WhatsApp number for the thank-you button; blank hides it.
 * - LEAD_FORM_ORIGINS: other origins (comma separated) that may post here; blank is none.
 */
export type LeadFormConfig = { legalEntityId: string; secret: string; waNumber: string | null; origins: string[] };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SECRET = /^[!-~]{32,200}$/;

/** The franchisor legal entity id alone (AI-30 files the Konten answer trail under it), whether or not the form is open. */
export function leadFormEntityId(env: Record<string, string | undefined> = process.env): string | null {
  const entity = env.LEAD_FORM_LEGAL_ENTITY_ID?.trim() ?? '';
  return UUID.test(entity) ? entity.toLowerCase() : null;
}

export function leadFormConfig(env: Record<string, string | undefined> = process.env): LeadFormConfig | null {
  const entity = env.LEAD_FORM_LEGAL_ENTITY_ID?.trim() ?? '';
  const secret = env.LEAD_FORM_SECRET ?? '';
  if (!UUID.test(entity) || !SECRET.test(secret)) return null;
  const digits = (env.LEAD_FORM_WA_NUMBER ?? '').replace(/[^0-9]/g, '');
  return {
    legalEntityId: entity.toLowerCase(),
    secret,
    waNumber: /^62[0-9]{8,13}$/.test(digits) ? digits : null,
    origins: (env.LEAD_FORM_ORIGINS ?? '')
      .split(',')
      .map((o) => o.trim())
      .filter(Boolean)
      .flatMap((o) => {
        try {
          return [new URL(o).origin];
        } catch {
          return [];
        }
      }),
  };
}

/** CORS only for a listed origin: the echo, never `*`, and no credentials are involved. */
export function corsFor(origin: string | null, allowed: readonly string[]): Record<string, string> {
  return origin && allowed.includes(origin) ? { 'access-control-allow-origin': origin, vary: 'Origin' } : {};
}
