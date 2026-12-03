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

/** How bad an agent's state is, for ordering: a failure, then a cost at the cap, then low approval, then a pause. */
export const severityOf = (reasons: readonly CheckReason[], status: StatusId): number =>
  (reasons.some((x) => x.kind === 'failed') ? 8 : 0) + (reasons.some((x) => x.kind === 'cost') ? 4 : 0) + (reasons.some((x) => x.kind === 'approval') ? 2 : 0) + (status === 'DIJEDA' ? 1 : 0);

type Ordered = { built: boolean; status: StatusId; reasons: readonly CheckReason[] };

/**
 * "Urut dari yang paling perlu dicek": agents to check first (most severe first), then the other working agents, then the
 * paused or switched off ones, then the ones not built yet. Within a group the roster order stays.
 */
export function sortAgents<T extends Ordered>(rows: readonly T[]): T[] {
  const group = (r: T): number => (!r.built ? 3 : r.reasons.length > 0 ? 0 : r.status === 'DIJEDA' || r.status === 'MATI' ? 2 : 1);
  return rows
    .map((r, order) => ({ r, order, g: group(r) }))
    .sort((a, b) => a.g - b.g || (a.g === 0 ? severityOf(b.r.reasons, b.r.status) - severityOf(a.r.reasons, a.r.status) : 0) || a.order - b.order)
    .map((x) => x.r);
}

/** How many agents the headline names: the most severe first, the rest are in the KPI "Agen mana yang perlu dicek?". */
const HEADLINE_AGENTS = 2;

/**
 * The sentence under "Tim agen AI": what needs a check or is paused, phrases grouped per agent ("Follow-up sering ditolak dan
 * sedang dijeda"), at most two agents, a failure first, then a cost at the cap, then approval, then a pause; or "Semua agen
 * bekerja normal.".
 */
export function listHeadline(rows: Headed[]): string {
  const said = rows
    .map((r, order) => {
      const cost = r.reasons.find((x) => x.kind === 'cost');
      const failed = r.reasons.some((x) => x.kind === 'failed');
      const often = r.reasons.some((x) => x.kind === 'approval');
      const paused = r.status === 'DIJEDA';
      // Words after the first one leave the name out.
      const words: [boolean, (first: boolean) => string][] = [
        [failed, (f) => (f ? `kerja terakhir ${r.name} gagal` : 'kerja terakhirnya gagal')],
        [!!cost, (f) => `${f ? `${r.name} ` : ''}${r.status === 'PLAFON' ? 'sudah' : 'hampir'} mencapai plafon`],
        [often, (f) => `${f ? `${r.name} ` : ''}sering ditolak`],
        [paused, (f) => `${f ? `${r.name} ` : ''}sedang dijeda`],
      ];
      const parts = words.filter(([on]) => on).map(([, say], k) => say(k === 0));
      return { order, parts, severity: severityOf(r.reasons, r.status) };
    })
    .filter((x) => x.parts.length > 0)
    .sort((a, b) => b.severity - a.severity || a.order - b.order)
    .slice(0, HEADLINE_AGENTS)
    .map((x) => joined(x.parts));
  return said.length === 0 ? 'Semua agen bekerja normal.' : `${upper(joined(said))}.`;
}

/** The sentence under an agent's name, from the facts of today only. */
export function agentHeadline(a: {
  name: string;
  status: StatusId;
  percent: number | null;
  lastAt: string | null;
  lastUnreadable?: boolean;
  /** Only for an agent flagged "Sering ditolak": its rejections of the last 30 days, and the rule behind most of them. */
  rejection?: { n: number; of: number; cause: string | null };
}): string {
  const parts = [`Agen ${a.name} ${lower(STATUS[a.status].text)}.`];
  if (a.percent !== null) parts.push(`Biaya bulan ini ${a.percent}% dari plafon.`);
  if (a.rejection) parts.push(`${a.rejection.n} dari ${a.rejection.of} hasilnya ditolak dalam 30 hari${a.rejection.cause ? `, sebagian besar karena ${lower(a.rejection.cause)}` : ''}.`);
  parts.push(a.lastUnreadable ? 'Kerja terakhir tidak terbaca.' : a.lastAt ? `Kerja terakhir ${a.lastAt}.` : 'Belum ada kerja tercatat.');
  return parts.join(' ');
}

/** "Tiga hal menunggu keputusan Anda pagi ini.": a count under 10 spelled out at the start of the sentence, as the design writes it. */
const WORDS = ['Nol', 'Satu', 'Dua', 'Tiga', 'Empat', 'Lima', 'Enam', 'Tujuh', 'Delapan', 'Sembilan'];
export const briefingHeadline = (waiting: number | null): string =>
  waiting === null ? 'Jumlah keputusan yang menunggu belum bisa dibaca.' : waiting === 0 ? 'Tidak ada hal yang menunggu keputusan Anda pagi ini.' : `${waiting < 10 ? WORDS[waiting] : waiting} hal menunggu keputusan Anda pagi ini.`;

/** "Dari 7 lead kemarin, 5 dikontak dalam 2 jam kerja." Null when there was no lead to count. */
export const contactSentence = (m: { onTime: number; of: number } | null): string | null =>
  m && m.of > 0 ? `Dari ${m.of} lead kemarin, ${m.onTime} dikontak dalam 2 jam kerja.` : null;
