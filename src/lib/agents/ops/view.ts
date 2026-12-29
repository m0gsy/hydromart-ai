// Who sees the flags of the three agents that check the depots, and the hydromart screen behind each rule: the figures are read
// there, by someone scoped to those depots.
import type { OpsAgent, OpsRule } from './rules';

export const OPS_AGENTS: readonly OpsAgent[] = ['stok-depot', 'kepatuhan', 'sdm-ops'];
export const isOpsAgent = (id: string): id is OpsAgent => (OPS_AGENTS as readonly string[]).includes(id);

/** The agent's own boss, head office, Direksi and SUPER_ADMIN: not every holder of aiTeamRead. */
export const mayViewOpsFlags = (role: string, bossRole: string): boolean => role === bossRole || ['HEAD_OFFICE', 'DIREKTUR', 'SUPER_ADMIN'].includes(role);

export const OPS_RULE: Record<OpsRule, string> = {
  STOCK_OUT: 'Ada stok yang habis',
  STOCK_LOW: 'Ada stok di bawah batas minimum',
  WATER_TEST_FAILED: 'Uji air terakhir gagal',
  WATER_TEST_OVERDUE: 'Uji air lewat jatuh tempo',
  WATER_NEVER_TESTED: 'Belum ada uji air tercatat',
  HOLD_LONG: 'Hold mutu sudah 7 hari atau lebih',
  PERMIT_EXPIRED: 'Izin sudah lewat masa berlaku',
  PERMIT_EXPIRING: 'Izin habis dalam 30 hari',
  PERMITS_MISSING: 'Belum ada izin tercatat',
  FOLLOW_UP_OVERDUE: 'Tindak lanjut temuan lewat tenggat',
  VISIT_OVERDUE: 'Kunjungan supervisor terakhir lebih dari 30 hari lalu',
  VISITS_NEVER: 'Belum pernah ada kunjungan supervisor tercatat',
  ATTENDANCE_LOW: 'Persentase kehadiran sebulan di bawah 90%',
};

const STOCK = { label: 'Stok', path: '/dashboard/inventory' };
const QUALITY = { label: 'Mutu air dan izin', path: '/dashboard/quality' };
const VISITS = { label: 'Kunjungan', path: '/dashboard/visits' };
const ATTENDANCE = { label: 'Absensi', path: '/hr/attendance' };

/** The one screen to open for a rule. */
export function opsLinks(rule: string, webOrigin: string): { label: string; href: string }[] {
  const s = rule.startsWith('STOCK_') ? STOCK : /^(WATER|HOLD|PERMIT)/.test(rule) ? QUALITY : rule === 'ATTENDANCE_LOW' ? ATTENDANCE : VISITS;
  return [{ label: s.label, href: new URL(s.path, webOrigin).href }];
}
