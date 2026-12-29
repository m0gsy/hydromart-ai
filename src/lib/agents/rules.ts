// AI-29: who may do what to an agent, and what an agent's status chip says. Pure, so every rule is
// tested without a database. The access comes from hydromart-digital (src/lib/agents/access.ts)
// and is asked again on every change.
export type TeamAccess = { read: boolean; manage: boolean; stop: boolean; role: string };

export type AgentRef = { id: string; bossRole: string };
export type Lock = { lockedByRole: string } | null;

/** Stopping: whoever holds aiTeamManage or aiTeamStop, and the agent's own boss role. */
export const canStop = (a: TeamAccess, agent: AgentRef): boolean => a.manage || a.stop || a.role === agent.bossRole;

/**
 * Switching on (Direksi and SUPER_ADMIN hold aiTeamManage). An agent its boss stopped is switched
 * on again only by that boss or by Direksi: not by SUPER_ADMIN or anyone else who holds manage.
 */
export function canSwitchOn(a: TeamAccess, agent: AgentRef, lock: Lock): boolean {
  if (lock && lock.lockedByRole === agent.bossRole) return a.role === lock.lockedByRole || (a.manage && a.role === 'DIREKTUR');
  return a.manage;
}

/**
 * A lock the agent's boss put on it stays the boss's: stopping again, or "Hentikan semua agen", by
 * anyone else (Direksi too) leaves it, so only the boss or Direksi can still switch the agent on. Any other lock
 * (or none) is replaced by the new stopper's.
 */
export const mayReplaceLock = (lock: Lock, agent: AgentRef, role: string): boolean =>
  !lock || lock.lockedByRole !== agent.bossRole || role === lock.lockedByRole;

/**
 * The lock an approval never lifts: the one the agent's own boss put on it. Every stop by a person leaves a lock, and any other
 * (Direksi, head office, "Hentikan semua agen") is one a manager may lift, with the switch or by approving a draft that switches the agent on.
 */
export const bossLocked = (lock: Lock, agent: Pick<AgentRef, 'bossRole'>): boolean => lock !== null && lock.lockedByRole === agent.bossRole;

export type Chip = 'AKTIF' | 'DIHENTIKAN' | 'DIKUNCI_ATASAN' | 'PLAFON_TERCAPAI' | 'BELUM_AKTIF' | 'BELUM_DIBANGUN' | 'DIBANGUN_MATI';

/** The one status an agent shows, in this order of precedence. */
export function agentChip(x: { built: boolean; switchedOff: boolean; lock: Lock; bossRole: string; capped: boolean; keyReady: boolean; featureOff?: boolean }): Chip {
  if (!x.built) return 'BELUM_DIBANGUN';
  if (x.featureOff) return 'DIBANGUN_MATI';
  if (x.switchedOff) return x.lock?.lockedByRole === x.bossRole ? 'DIKUNCI_ATASAN' : 'DIHENTIKAN';
  if (x.capped) return 'PLAFON_TERCAPAI';
  if (!x.keyReady) return 'BELUM_AKTIF';
  return 'AKTIF';
}

export const CHIP_TEXT: Record<Chip, string> = {
  AKTIF: 'Aktif',
  DIHENTIKAN: 'Dihentikan',
  DIKUNCI_ATASAN: 'Dikunci atasan',
  PLAFON_TERCAPAI: 'Plafon tercapai',
  BELUM_AKTIF: 'Belum aktif: kunci API belum dipasang',
  BELUM_DIBANGUN: 'Belum dibangun',
  DIBANGUN_MATI: 'Dibangun, belum bisa menyala di server ini',
};

/** The words every agent suggestion carries. */
export const NOT_A_DECISION = 'bukan keputusan';

/** A rupiah figure of a form: whole rupiah, digits only, 1 to 100 million. */
export function parseIdr(raw: string, max = 100_000_000): number | null {
  if (!/^[0-9]{1,9}$/.test(raw.trim())) return null;
  const n = Number(raw);
  return n >= 1 && n <= max ? n : null;
}

/** Micro-rupiah, as the guard counts: a rupiah is a million of them. */
export const toMicro = (idr: number): bigint => BigInt(idr) * 1_000_000n;
export const fromMicro = (micro: bigint): number => Number(micro / 1_000_000n);
