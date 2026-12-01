// Roles as the business says them. Server-safe: the shell (a client module) imports it, and so do server blocks.
const ROLE_NAME: Record<string, string> = {
  SUPER_ADMIN: 'Super admin',
  DIREKTUR: 'Direktur',
  HEAD_OFFICE: 'Kantor pusat',
  MANAGER: 'Manajer',
  SUPERVISOR: 'Supervisor',
  ASSISTANT_SUPERVISOR: 'Asisten supervisor',
  FINANCE: 'Keuangan',
  HR: 'SDM',
  MARKETING: 'Pemasaran',
};

/** Any other role is shown as its own name, readable. */
export const roleName = (role: string): string => ROLE_NAME[role] ?? role.charAt(0) + role.slice(1).toLowerCase().replace(/_/g, ' ');
