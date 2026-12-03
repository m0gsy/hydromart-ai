// AI-12b: the unified approval inbox's pure rules: when each kind is due, who it goes to when
// overdue, who may decide it, and its rule checks. No database here, so each is tested alone.
import type { RuleCheck } from '@/components/approval';
import type { TeamAccess } from '@/lib/agents/rules';
import type { HoldVerdict } from '@/lib/depot/hold';
import { addDays } from '@/lib/read/format';

export type ApprovalKind = 'PLAYBOOK' | 'TARGET' | 'FLAG' | 'CLAIM' | 'CONTENT' | 'SITUS' | 'TEMPLAT' | 'REKENING' | 'IKLAN' | 'PLAFON_AGEN';
export const KINDS: readonly ApprovalKind[] = ['PLAYBOOK', 'TARGET', 'FLAG', 'CLAIM', 'CONTENT', 'SITUS', 'TEMPLAT', 'REKENING', 'IKLAN', 'PLAFON_AGEN'];

const DAY_MS = 86_400_000;

/** The due rules, in one place (owner, 27 Nov 2026). */
export const DUE = {
  /** A playbook version is due this many days after it was proposed. */
  playbookDays: 3,
  /** A finance flag is due this many days after it was raised. */
  flagDays: 2,
  /** A submitted claim is due this many days after it was submitted (AI-30). */
  claimDays: 3,
  /** A submitted post is due this many days after submission, or by noon WIB the day before it should go live, whichever is earlier. */
  contentDays: 2,
  /** A submitted site page version is due this many days after submission (AI-15). */
  situsDays: 2,
  /** A submitted quote or proposal template is due this many days after submission (AI-24). */
  templatDays: 2,
  /** A submitted official bank account is due this many days after submission (AI-25a). */
  rekeningDays: 2,
  /** A submitted ad variant is due this many days after submission, or by noon WIB the working day before its first planned day, whichever is earlier (AI-30c). */
  iklanDays: 2,
  /** A cap proposal is due this many days after the Kepala Tim made it (AK-9b): the agent may stop before the month ends. */
  plafonDays: 1,
  /** A weekly target is due on Monday of its week at this hour, WIB. */
  targetHourWib: 12,
} as const;

/** The role an overdue item is escalated to. */
export const ESCALATE_TO: Record<ApprovalKind, string> = { PLAYBOOK: 'SUPER_ADMIN', TARGET: 'DIREKTUR', FLAG: 'DIREKTUR', CLAIM: 'DIREKTUR', CONTENT: 'DIREKTUR', SITUS: 'DIREKTUR', TEMPLAT: 'DIREKTUR', REKENING: 'DIREKTUR', IKLAN: 'DIREKTUR', PLAFON_AGEN: 'DIREKTUR' };

/**
 * `at` is the proposal/raise time; for a target it is its weekStart (a WIB Monday, YYYY-MM-DD). A post
 * (CONTENT) also needs `scheduledOn`, the WIB day it should go live; an ad (IKLAN) its `planStart`.
 */
export function dueAt(kind: ApprovalKind, at: Date | string, scheduledOn?: string): Date {
  if (kind === 'TARGET') return new Date(`${at as string}T${String(DUE.targetHourWib).padStart(2, '0')}:00:00+07:00`);
  const days = { PLAYBOOK: DUE.playbookDays, FLAG: DUE.flagDays, CLAIM: DUE.claimDays, CONTENT: DUE.contentDays, SITUS: DUE.situsDays, TEMPLAT: DUE.templatDays, REKENING: DUE.rekeningDays, IKLAN: DUE.iklanDays, PLAFON_AGEN: DUE.plafonDays }[kind];
  const due = new Date(new Date(at).getTime() + days * DAY_MS);
  if ((kind !== 'CONTENT' && kind !== 'IKLAN') || scheduledOn === undefined) return due;
  const dayBefore = new Date(`${addDays(scheduledOn, -1)}T${String(DUE.targetHourWib).padStart(2, '0')}:00:00+07:00`);
  return dayBefore.getTime() < due.getTime() ? dayBefore : due;
}

export const isOverdue = (due: Date, now: Date): boolean => now.getTime() > due.getTime();

/**
 * Exactly the checks of the existing actions (control.ts): playbook and target need aiTeamManage;
 * a flag needs aiTeamManage or the role of the Keuangan agent's boss.
 */
export function mayDecide(kind: ApprovalKind, access: TeamAccess, keuanganBossRole: string | null): boolean {
  if (kind === 'FLAG') return access.manage || (keuanganBossRole !== null && access.role === keuanganBossRole);
  return access.manage;
}

const MANUAL: Record<ApprovalKind, string> = {
  PLAYBOOK: 'Isi playbook sudah dibaca dan sesuai aturan',
  TARGET: 'Angka usulan target masuk akal',
  FLAG: 'Angka di balik tanda sudah dilihat di layar hydromart',
  CLAIM: 'Sumber klaim sudah dibuka dan isinya cocok',
  CONTENT: 'Naskah sudah dibaca dan sesuai aturan',
  SITUS: 'Halaman sudah dibaca di pratinjau dan sesuai aturan',
  TEMPLAT: 'Templat sudah dibaca dan sesuai aturan',
  REKENING: 'Nomor dan nama pemilik sudah dicocokkan dengan surat bank atau buku rekening',
  IKLAN: 'Teks sudah dibaca dan sesuai kebijakan iklan Meta',
  PLAFON_AGEN: 'Laju biaya dan plafon baru masuk akal',
};

/**
 * The rule checks of an item. Automatic ones: the depot's quality hold (AI-12a), for an item tied to a
 * depot (held fails, silence (unknown) is manual, never a pass), and `auto`, the checks the inbox
 * computed for a claim or a post (AI-30). Every kind keeps a manual check.
 */
export function checksFor(kind: ApprovalKind, hold: HoldVerdict | null, auto: readonly RuleCheck[] = []): RuleCheck[] {
  const checks: RuleCheck[] = [...auto, { result: 'manual', text: MANUAL[kind] }];
  if (hold === null) return checks;
  const text = 'Depot tidak sedang quality hold';
  checks.unshift(
    hold === 'NOT_HELD'
      ? { result: 'pass', text, automatic: true }
      : hold === 'HELD'
        ? { result: 'fail', text, automatic: true }
        : { result: 'manual', text: `${text} (status belum diketahui, periksa sendiri)` },
  );
  return checks;
}
