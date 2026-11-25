/** AI-7d: what a "Minta akses" request asks for, read from the `untuk` query of the denied state's link. */

/** The nine data groups hydromart-digital's route takes (contracts/ai-v1/notifications.openapi.json). */
export const GROUPS = {
  scope: 'daftar depot dan cakupan data',
  money: 'data keuangan',
  stock: 'data stok',
  loyalty: 'data loyalti',
  franchise: 'data waralaba',
  hr: 'data SDM',
  customers: 'data pelanggan',
  delivery: 'data pengiriman',
  gallons: 'data galon',
} as const;
export type Group = keyof typeof GROUPS;

export type Target = { group: Group; legalEntityIds: [] } | { group: null; legalEntityIds: string[] };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const MAX_ENTITIES = 20;

/**
 * One group name, or 1 to 20 legal entity ids separated by commas. Anything else (a repeat, a
 * twentyfirst, a free sentence, a second `untuk`) is null: the page says it does not know the request.
 */
export function parseTarget(untuk: string | string[] | undefined): Target | null {
  if (typeof untuk !== 'string') return null;
  if (Object.hasOwn(GROUPS, untuk)) return { group: untuk as Group, legalEntityIds: [] };
  const ids = untuk.split(',').map((id) => id.toLowerCase());
  if (ids.length > MAX_ENTITIES || !ids.every((id) => UUID.test(id)) || new Set(ids).size !== ids.length) return null;
  return { group: null, legalEntityIds: ids.sort() };
}

/** The target as the page says it, in plain Indonesian. */
export function describeTarget(t: Target): string {
  return t.group ? GROUPS[t.group] : t.legalEntityIds.length === 1 ? 'data satu badan hukum' : `data ${t.legalEntityIds.length} badan hukum`;
}

/** The `untuk` value of a link to the form. */
export const targetParam = (t: Target) => t.group ?? t.legalEntityIds.join(',');
