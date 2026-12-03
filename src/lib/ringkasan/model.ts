// AK-4a: the view models behind the Ringkasan and Depot screens. Pure: raw read-API shapes in, the
// numbers and sentences of the Akrab design out. The only arithmetic is the one the design shows
// (daily target, percent of target, a week's change); nothing is invented.
import { change, dayMonth, monthLabel, percent, rupiah, rupiahJt } from '@/lib/read/format';
import type { Answer } from '@/lib/read/types';

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const obj = (v: unknown): Record<string, unknown> | null => (typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : null);

export const daysInMonth = (iso: string): number => {
  const [y, m] = iso.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
};

/**
 * The daily target: the month's target divided by the days of that month. hydromart (T-01 to T-04) keeps
 * monthly targets only (plan deviation 5), so this is the one place a daily figure is made.
 */
export const dailyTarget = (monthly: number, day: string): number => monthly / daysInMonth(day);

/** The depots of a split that have a monthly target above 0, against what they did on `day`. */
export type VsTarget = { actual: number; target: number; pct: number; used: number; of: number };

export function vsTarget(actual: ReadonlyMap<string, number>, monthly: ReadonlyMap<string, number | null>, day: string): VsTarget | null {
  let a = 0;
  let t = 0;
  let used = 0;
  for (const [id, value] of actual) {
    const m = monthly.get(id);
    if (typeof m !== 'number' || m <= 0) continue;
    a += value;
    t += dailyTarget(m, day);
    used += 1;
  }
  return used === 0 ? null : { actual: a, target: t, pct: (a / t) * 100, used, of: actual.size };
}

/** "Omzet kemarin Rp9,43 jt atau 99% dari target Rp9,50 jt (9 depot)." Without a target it names the omzet only. */
export function networkSentence(omzet: number | null, vs: VsTarget | null, depots: number): string | null {
  if (vs) {
    const n = vs.used === vs.of ? `${vs.used} depot` : `${vs.used} dari ${vs.of} depot punya target`;
    return `Omzet kemarin ${rupiah(vs.actual)} atau ${percent(vs.pct)} dari target ${rupiah(vs.target)} (${n}).`;
  }
  return omzet === null ? null : `Omzet kemarin ${rupiah(omzet)} (${depots} depot).`;
}

/** "Omzet kemarin Rp0,44 jt, 49% dari target." for one depot. */
export function depotSentence(omzet: number | null, vs: VsTarget | null): string | null {
  if (omzet === null) return null;
  return vs ? `Omzet kemarin ${rupiahJt(omzet)}, ${percent(vs.pct)} dari target.` : `Omzet kemarin ${rupiahJt(omzet)}.`;
}

/** "+5,7%" against the same weekday a week before; null without a base. */
export const weekChange = (now: number, before: number | null): string | null => (before === null ? null : change(now, before));

export function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? (s[mid] as number) : ((s[mid - 1] as number) + (s[mid] as number)) / 2;
}

// ---- what waits for a decision ----

export type AiDecision = { kind: 'ai'; id: string; title: string; meta: string; dueAt: number; overdue: boolean; href: string };
export type HdDecision = {
  kind: 'hd';
  key: string;
  count: number;
  oldestAt: number | null;
  href: string;
  /** AK-6b: one item of the queue (HD-AK3a); absent = the whole queue as one row. */
  item?: { id: string; title: string; amountRp: number | null; requesterRole: string | null; createdAt: string; depotId: string | null };
};
export type Decision = AiDecision | HdDecision;
export const MAX_DECISIONS = 3;

/** At most 3: overdue AI items, then HD queues oldest first, then the other AI items by due time. */
export function orderDecisions(ai: readonly AiDecision[], hd: readonly HdDecision[]): Decision[] {
  const byDue = (a: AiDecision, b: AiDecision) => a.dueAt - b.dueAt;
  const late = ai.filter((i) => i.overdue).sort(byDue);
  const rest = ai.filter((i) => !i.overdue).sort(byDue);
  const queues = [...hd].sort((a, b) => (a.oldestAt ?? Infinity) - (b.oldestAt ?? Infinity));
  return [...late, ...queues, ...rest].slice(0, MAX_DECISIONS);
}

// ---- cash ----

export type Cash = { recorded: number; shortfall: number };

const sumCash = (rows: Cash[]): Cash => ({ recorded: rows.reduce((s, r) => s + r.recorded, 0), shortfall: rows.reduce((s, r) => s + r.shortfall, 0) });

/** What a depot recorded (COD due + counter cash) and what is missing (COD shortfall + shift shortfall); null when any part is unknown. */
export function cashOf(u04: unknown, u05: unknown): Cash | null {
  const cod = obj(u04);
  const till = obj(u05);
  const expected = num(cod?.expectedIdr);
  const codShort = num(cod?.shortfallIdr);
  const cash = num(till?.cashIdr);
  const shiftShort = num(obj(till?.shiftVariance)?.shortfallIdr);
  if (expected === null || codShort === null || cash === null || shiftShort === null) return null;
  return { recorded: expected + cash, shortfall: codShort + shiftShort };
}

const rowsOf = (a: Answer | null | undefined): Map<string, unknown> | null => {
  if (!a || a.status !== 'ok') return null;
  const list = obj(a.value)?.byDepot;
  if (!Array.isArray(list)) return null;
  return new Map(list.flatMap((e) => (typeof obj(e)?.depotId === 'string' ? [[obj(e)!.depotId as string, obj(e)!.value] as [string, unknown]] : [])));
}

/** U-04 and U-05 split by depot -> each depot's cash and the network's; `total` is null while any depot is unknown (never a partial sum). */
export function cashByDepot(u04: Answer | null | undefined, u05: Answer | null | undefined): { byDepot: Map<string, Cash>; total: Cash | null } | null {
  const a = rowsOf(u04);
  const b = rowsOf(u05);
  if (!a || !b) return null;
  const byDepot = new Map<string, Cash>();
  let complete = true;
  for (const id of new Set([...a.keys(), ...b.keys()])) {
    const c = a.has(id) && b.has(id) ? cashOf(a.get(id), b.get(id)) : null;
    if (c) byDepot.set(id, c);
    else complete = false;
  }
  return { byDepot, total: complete && byDepot.size > 0 ? sumCash([...byDepot.values()]) : null };
}

/** The same two answers without a split (one network day, for the 7-day line). */
export const cashDay = (u04: Answer | null | undefined, u05: Answer | null | undefined): Cash | null =>
  u04?.status === 'ok' && u05?.status === 'ok' ? cashOf(u04.value, u05.value) : null;

// ---- the league against the daily target ----

export type TargetRow = { depotId: string; name: string; pct: number; gap: number; actual: number; target: number };

/** Depots ranked by percent of their daily target; those without a target (or without data) are listed apart, never ranked. */
export function rankVsTarget(
  depots: readonly { depotId: string; name: string }[],
  actual: ReadonlyMap<string, number>,
  monthly: ReadonlyMap<string, number | null>,
  day: string,
): { ranked: TargetRow[]; noTarget: string[]; noData: string[] } {
  const ranked: TargetRow[] = [];
  const noTarget: string[] = [];
  const noData: string[] = [];
  for (const { depotId, name } of depots) {
    const m = monthly.get(depotId);
    const value = actual.get(depotId);
    if (typeof m !== 'number' || m <= 0) noTarget.push(name);
    else if (value === undefined) noData.push(name);
    else {
      const target = dailyTarget(m, day);
      ranked.push({ depotId, name, pct: (value / target) * 100, gap: value - target, actual: value, target });
    }
  }
  ranked.sort((x, y) => y.pct - x.pct || x.name.localeCompare(y.name, 'id'));
  return { ranked, noTarget, noData };
}

// ---- which Keuangan flag explains a cash shortfall ----

export const CASH_FLAG_RULES: readonly string[] = ['REPEATED_SHORTFALL', 'LARGE_SHORTFALL'];

/** A flag's period as people say it: "17 Nov", "11 Nov sampai 17 Nov", or the month "November 2026". */
export function periodText(period: string): string {
  const [from, to] = period.split('..');
  if (to !== undefined && from !== undefined) return from === to ? dayMonth(from) : `${dayMonth(from)} sampai ${dayMonth(to)}`;
  return period.length === 7 ? monthLabel(`${period}-01`) : period;
}

/** A flag's period is "YYYY-MM-DD..YYYY-MM-DD" or the month "YYYY-MM": does it include `day`? */
export function periodCovers(period: string, day: string): boolean {
  const [from, to] = period.split('..');
  if (to !== undefined) return from !== undefined && from <= day && day <= to;
  return period.length === 7 && day.startsWith(period);
}

/**
 * Whether an open flag about cash covers the shortfall of `day`: a cash rule, a period that includes the day, and a depot
 * that is one of those that came up short. A flag for the whole scope (no depot) covers only the network figure (`wide`).
 */
export function shortfallExplained(
  flags: readonly { rule: string; period: string; depotId: string | null }[],
  day: string,
  shortDepots: ReadonlySet<string>,
  wide: boolean,
): boolean {
  return flags.some((f) => CASH_FLAG_RULES.includes(f.rule) && periodCovers(f.period, day) && (f.depotId === null ? wide : shortDepots.has(f.depotId)));
}
