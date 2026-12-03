// AK-4d: what the Tim AI screens say about an agent, from today's data only: its status word, whether it needs a
// check, and the cost pace. Pure, so every rule is tested without a database. Approval rates are not here (AI-AK9).
import { addDays, wibDate } from '@/lib/read/format';

import { CHECK_CAP, NEAR_CAP, OFTEN_REJECTED } from './angka';
import type { Chip } from './rules';

/** Log lines that record a person's control of the agent, not work the agent did. */
export const CONTROL_KINDS = ['STOPPED', 'STARTED', 'CAP_SET', 'SETTINGS_SET'] as const;
export const isControl = (kind: string): boolean => (CONTROL_KINDS as readonly string[]).includes(kind);

export type StatusId = 'BERJALAN' | 'DIJEDA' | 'MATI' | 'PLAFON' | 'BELUM_AKTIF' | 'BELUM_DIBANGUN' | 'GAGAL';
export type StatusKind = 'running' | 'hold' | 'off' | 'attention' | 'empty' | 'failed';
export const STATUS: Record<StatusId, { text: string; kind: StatusKind }> = {
  BERJALAN: { text: 'Berjalan', kind: 'running' },
  DIJEDA: { text: 'Dijeda oleh manusia', kind: 'hold' },
  MATI: { text: 'Mati', kind: 'off' },
  PLAFON: { text: 'Plafon tercapai', kind: 'attention' },
  BELUM_AKTIF: { text: 'Belum aktif', kind: 'empty' },
  BELUM_DIBANGUN: { text: 'Belum dibangun', kind: 'off' },
  GAGAL: { text: 'Gagal', kind: 'failed' },
};

/**
 * Today's chip as the design's word. Running and ready is "Berjalan", unless the latest work (not a control entry)
 * failed: then "Gagal". Switched off by a person is "Dijeda oleh manusia"; locked by the boss or the feature off is "Mati".
 */
export function statusOf(chip: Chip, lastOutcome: string | null): StatusId {
  switch (chip) {
    case 'AKTIF':
      return lastOutcome === 'FAILED' ? 'GAGAL' : 'BERJALAN';
    case 'DIHENTIKAN':
      return 'DIJEDA';
    case 'DIKUNCI_ATASAN':
    case 'DIBANGUN_MATI':
      return 'MATI';
    case 'PLAFON_TERCAPAI':
      return 'PLAFON';
    case 'BELUM_AKTIF':
      return 'BELUM_AKTIF';
    case 'BELUM_DIBANGUN':
      return 'BELUM_DIBANGUN';
  }
}

export { CHECK_CAP, NEAR_CAP };

/** Spent as a whole percent of the cap; null without a cap (or a cap of 0). */
export const capPercent = (spent: number, cap: number | null): number | null => (cap && cap > 0 ? Math.round((spent / cap) * 100) : null);

export type CheckReason = { kind: 'cost'; percent: number } | { kind: 'failed' } | { kind: 'approval'; percent: number };

/**
 * The rule: cost at 90 % of the cap or more, the latest work failed, or approval under 70 % (AK-9a; `approval` is null
 * when there are too few decisions, which is never a reason). Only a built agent can need a check.
 */
export function checkReasons(a: { built: boolean; spentIdr: number; capIdr: number | null; lastOutcome: string | null; approval?: number | null }): CheckReason[] {
  if (!a.built) return [];
  const out: CheckReason[] = [];
  if (a.capIdr && a.capIdr > 0 && (a.spentIdr / a.capIdr) * 100 >= CHECK_CAP) out.push({ kind: 'cost', percent: capPercent(a.spentIdr, a.capIdr) as number });
  if (a.lastOutcome === 'FAILED') out.push({ kind: 'failed' });
  if (a.approval != null && a.approval < OFTEN_REJECTED) out.push({ kind: 'approval', percent: a.approval });
  return out;
}

const daysIn = (day: string): number => new Date(Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)), 0)).getUTCDate();
const dayOfMonth = (day: string): number => Number(day.slice(8, 10));

/**
 * The running cap: cap x days gone (to yesterday) / days in the month. Null on the 1st (no day is gone), so the page
 * says nothing instead of comparing with 0.
 */
export function pace(capIdr: number | null, now: Date | number): number | null {
  if (capIdr === null || capIdr <= 0) return null;
  const day = wibDate(now);
  const gone = dayOfMonth(day) - 1;
  return gone <= 0 ? null : Math.round((capIdr * gone) / daysIn(day));
}

export type Pace = { runningCap: number; over: boolean };
export const paceOf = (spentIdr: number, capIdr: number | null, now: Date | number): Pace | null => {
  const runningCap = pace(capIdr, now);
  return runningCap === null ? null : { runningCap, over: spentIdr > runningCap };
};

/**
 * The day the cap is passed at the pace of the last 7 days (week / 7 a day), counted from today. Only a real rate and a
 * day inside this month count; else null and the sentence is left out.
 */
export function capDate(spentIdr: number, capIdr: number | null, weekIdr: number, now: Date | number): string | null {
  if (!capIdr || weekIdr <= 0 || spentIdr >= capIdr) return null;
  const today = wibDate(now);
  const days = Math.ceil(((capIdr - spentIdr) * 7) / weekIdr);
  const at = addDays(today, days);
  return at.slice(0, 7) === today.slice(0, 7) ? at : null;
}

/** The filter of the list: `?tampil=`. */
export type Filter = 'semua' | 'dicek' | 'dijeda';
export const filterOf = (raw: string | undefined): Filter => (raw === 'dicek' || raw === 'dijeda' ? raw : 'semua');

export type Listed = { built: boolean; status: StatusId; needsCheck: boolean };
export const isPausedOrOff = (a: Listed): boolean => a.status === 'DIJEDA' || a.status === 'MATI';
export const matches = (a: Listed, f: Filter): boolean => (f === 'semua' ? true : f === 'dicek' ? a.needsCheck : isPausedOrOff(a));

/** "1 gagal, 1 dijeda oleh manusia": the built agents that are not running, counted by their word. */
export function breakdown(rows: { built: boolean; status: StatusId }[]): string {
  const n = new Map<StatusId, number>();
  for (const r of rows) if (r.built && r.status !== 'BERJALAN') n.set(r.status, (n.get(r.status) ?? 0) + 1);
  return [...n].map(([s, c]) => `${c} ${STATUS[s].text.toLowerCase()}`).join(', ');
}

const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
const upper = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const joined = (parts: string[]) => (parts.length < 2 ? (parts[0] ?? '') : `${parts.slice(0, -1).join(', ')} dan ${parts[parts.length - 1]}`);

type Headed = { name: string; status: StatusId; reasons: CheckReason[]; built: boolean };

/** The sentence under "Tim agen AI": what needs a check or is paused, or "Semua agen bekerja normal." */
export function listHeadline(rows: Headed[]): string {
  const parts: string[] = [];
  for (const r of rows) {
    if (r.reasons.some((x) => x.kind === 'cost')) parts.push(`${r.name} ${r.status === 'PLAFON' ? 'sudah' : 'hampir'} mencapai plafon`);
    if (r.reasons.some((x) => x.kind === 'failed')) parts.push(`kerja terakhir ${r.name} gagal`);
    if (r.reasons.some((x) => x.kind === 'approval')) parts.push(`${r.name} sering ditolak`);
    if (r.status === 'DIJEDA') parts.push(`${r.name} sedang dijeda`);
  }
  const done = [...new Set(parts)];
  return done.length === 0 ? 'Semua agen bekerja normal.' : `${upper(joined(done))}.`;
}

/** The sentence under an agent's name, from the facts of today only. */
export function agentHeadline(a: { name: string; status: StatusId; percent: number | null; lastAt: string | null; lastUnreadable?: boolean }): string {
  const parts = [`Agen ${a.name} ${lower(STATUS[a.status].text)}.`];
  if (a.percent !== null) parts.push(`Biaya bulan ini ${a.percent}% dari plafon.`);
  parts.push(a.lastUnreadable ? 'Kerja terakhir tidak terbaca.' : a.lastAt ? `Kerja terakhir ${a.lastAt}.` : 'Belum ada kerja tercatat.');
  return parts.join(' ');
}

/** "Tiga hal menunggu keputusan Anda pagi ini.": the number as a figure, never an invented word. */
export const briefingHeadline = (waiting: number | null): string =>
  waiting === null ? 'Jumlah keputusan yang menunggu belum bisa dibaca.' : waiting === 0 ? 'Tidak ada hal yang menunggu keputusan Anda pagi ini.' : `${waiting} hal menunggu keputusan Anda pagi ini.`;

/** "Dari 7 lead kemarin, 5 dikontak dalam 2 jam kerja." Null when there was no lead to count. */
export const contactSentence = (m: { onTime: number; of: number } | null): string | null =>
  m && m.of > 0 ? `Dari ${m.of} lead kemarin, ${m.onTime} dikontak dalam 2 jam kerja.` : null;
