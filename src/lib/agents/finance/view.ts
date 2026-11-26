// AI-31: who may see the Keuangan flags, and where the person who may sees the figures behind one.
// A flag holds ids, a rule, a period and a severity: no amount. The numbers are read at hydromart-digital,
// on the screens below, by someone scoped to those depots.
import type { FinanceRule } from '@/generated/prisma/client';

/** By the role of the viewer's own token (up to 15 minutes old): not every holder of aiTeamRead. */
export const FLAG_VIEW_ROLES: readonly string[] = ['FINANCE', 'HEAD_OFFICE', 'DIREKTUR', 'SUPER_ADMIN'];
export const mayViewFlags = (role: string): boolean => FLAG_VIEW_ROLES.includes(role);

const COD = { label: 'Setoran COD', path: '/dashboard/settlements' };
const TILL = { label: 'Kas kasir', path: '/dashboard/cashbook' };
const WAITING = { label: 'Pembayaran menunggu', path: '/dashboard/payments' };

/** The hydromart screens to open for a rule (U-04 settlements, U-05 till cash, U-02 waiting payments). */
export function flagLinks(rule: FinanceRule, webOrigin: string): { label: string; href: string }[] {
  const screens = rule === 'PAYMENT_AGE_8_PLUS' ? [WAITING] : rule === 'AGENT_SPEND_PACE' ? [] : [COD, TILL];
  return screens.map((s) => ({ label: s.label, href: new URL(s.path, webOrigin).href }));
}
