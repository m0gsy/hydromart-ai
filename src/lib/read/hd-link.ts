// Where a depot card sends the reader in HYDROMART, by the HD access rule (packages/access, checked on origin/main):
//   /hq/depots/detail?id=<id> needs hqConsole AND depotDirectory = HEAD_OFFICE, DIREKTUR, SUPER_ADMIN
//   /dashboard/depots         needs depotDirectory only          = KEPALA_DEPOT, MANAGER, FRANCHISE_OWNER (plus the three above)
// Every other role (FINANCE, MARKETING, SUPERVISOR, custom roles, ...) gets null: no link, never a link that ends in access denied.
export const HQ_DEPOTS = ['HEAD_OFFICE', 'DIREKTUR', 'SUPER_ADMIN'];
const OWN_DEPOTS = ['KEPALA_DEPOT', 'MANAGER', 'FRANCHISE_OWNER'];

export function depotHdHref(origin: string, depotId: string | undefined, role: string): string | null {
  if (HQ_DEPOTS.includes(role)) return depotId ? `${origin}/hq/depots/detail?id=${encodeURIComponent(depotId)}` : `${origin}/hq/depots`;
  return OWN_DEPOTS.includes(role) ? `${origin}/dashboard/depots` : null;
}
