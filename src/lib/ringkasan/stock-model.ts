// AI-AK6b: view models for the stock, lab, quality-hold and stopped-customer blocks of Ringkasan and the depot page.
// Pure: raw answers in, rows out. A value the API did not give is null, never 0 (the API's own reasons are kept as they are).
import { addDays, count, dayMonth, wibDate } from '@/lib/read/format';
import type { Answer } from '@/lib/read/types';

const obj = (v: unknown): Record<string, unknown> | null => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);
const byDepot = (a: Answer | null | undefined): Record<string, unknown>[] | null => {
  if (!a || a.status !== 'ok') return null;
  const list = obj(a.value)?.byDepot;
  return Array.isArray(list) ? list.flatMap((e) => (obj(e) && typeof obj(e)?.depotId === 'string' ? [obj(e) as Record<string, unknown>] : [])) : null;
};

// ---- stock: S-01 (items per depot) and S-07 (cover days) ----

export type StockItem = { item: string; onHand: number; available: number | null; dailyUse: number | null; coverDays: number | null; reason: string | null };

/** Per depot, the items S-01 lists with S-07's cover days; either answer may be missing (null) and the item still stands. */
export function stockOf(s01: Answer | null | undefined, s07: Answer | null | undefined): Map<string, StockItem[]> {
  const out = new Map<string, StockItem[]>();
  const cover = new Map<string, Map<string, Record<string, unknown>>>();
  for (const d of byDepot(s07) ?? []) cover.set(d.depotId as string, new Map((Array.isArray(d.items) ? d.items : []).flatMap((i) => (str(obj(i)?.item) ? [[obj(i)?.item as string, obj(i) as Record<string, unknown>] as const] : []))));
  const seen = new Set<string>();
  for (const d of byDepot(s01) ?? []) {
    const id = d.depotId as string;
    seen.add(id);
    const items: StockItem[] = [];
    for (const i of Array.isArray(d.items) ? d.items : []) {
      const o = obj(i);
      const onHand = num(o?.onHand);
      if (!o || !str(o.item) || onHand === null) continue;
      const c = cover.get(id)?.get(o.item as string);
      items.push({ item: o.item as string, onHand, available: num(o.available), dailyUse: num(c?.dailyUse), coverDays: num(c?.coverDays), reason: str(c?.reason) });
    }
    out.set(id, items);
  }
  // A depot S-07 knows and S-01 does not (S-01 unread): S-07 carries onHand too.
  for (const [id, items] of cover) {
    if (seen.has(id)) continue;
    out.set(id, [...items.values()].flatMap((c) => (num(c.onHand) !== null && str(c.item) ? [{ item: c.item as string, onHand: c.onHand as number, available: null, dailyUse: num(c.dailyUse), coverDays: num(c.coverDays), reason: str(c.reason) }] : [])));
  }
  return out;
}

const nf = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 1 });
/** A rate with at most one decimal and its unit: "12,5 galon". */
export const rate = (n: number, unit: string): string => `${nf.format(n)} ${unit}`;
/** "1,4 hari" (one decimal, as the API rounds it). */
export const coverText = (n: number): string => `${nf.format(n)} hari`;
export const LOW_COVER_DAYS = 2;

export type TutupRow = { depotId: string; name: string; onHand: number; coverDays: number | null; reason: string | null; low: boolean };

/**
 * The depots with the least tutup galon cover: every depot under 2 days, and the lowest ones to make 3. The rest are safe
 * ("N depot lainnya aman") only when their cover is 2 days or more, or the API says there is no use yet; a depot whose cover
 * is simply unread (S-07 down, or no line for it) is counted apart as `unread`, never as safe.
 * A depot with no cover figure and the reason "belum ada pemakaian" sorts last and keeps that reason.
 */
export function tutupTable(depots: readonly { depotId: string; name: string }[], stock: ReadonlyMap<string, StockItem[]>, show = 3): { rows: TutupRow[]; others: number; unread: number } {
  const known: TutupRow[] = [];
  let unread = 0;
  for (const d of depots) {
    const t = stock.get(d.depotId)?.find((i) => i.item === 'TUTUP');
    if (!t) continue;
    if (t.coverDays === null && t.reason !== NO_USE) unread += 1;
    else known.push({ depotId: d.depotId, name: d.name, onHand: t.onHand, coverDays: t.coverDays, reason: t.reason, low: t.coverDays !== null && t.coverDays < LOW_COVER_DAYS });
  }
  known.sort((a, b) => (a.coverDays ?? Infinity) - (b.coverDays ?? Infinity) || a.name.localeCompare(b.name));
  const rows = known.filter((r, i) => r.low || i < show);
  return { rows, others: known.length - rows.length, unread };
}

/** S-07's reason for "no use in the 14 days": nothing to run out of. */
const NO_USE = 'belum ada pemakaian';

/**
 * The title phrase of a lab-retest decision ("Setujui uji lab ulang lebih cepat untuk <depot>?", Desain Akrab page 7).
 * Neither the HYDROMART contract nor its staging mock has such an item yet (HD builds titles from fixed structured readers),
 * so this is the PDF's wording. Follow-up: HD adds a `kind` field to PendingItem and this match goes away.
 */
export const LAB_RETEST_TITLE = /uji lab ulang/i;

const ITEM_NAME: Record<string, string> = { TUTUP: 'Tutup galon', SEGEL: 'Segel', GALON: 'Galon deposit di gudang' };
const ITEM_UNIT: Record<string, string> = { TUTUP: 'pcs', SEGEL: 'pcs', GALON: 'galon' };
export type DepotStockRow = { item: string; stock: string; cover: string; low: boolean };

/** One depot's stock table: item, stock, "Cukup untuk" (or why there is none). */
export function depotStock(items: readonly StockItem[] | undefined): DepotStockRow[] {
  return ['TUTUP', 'SEGEL', 'GALON'].flatMap((k) => {
    const i = items?.find((x) => x.item === k);
    return i
      ? [{ item: ITEM_NAME[k] as string, stock: count(i.onHand, ITEM_UNIT[k] as string), cover: i.coverDays !== null ? coverText(i.coverDays) : (i.reason ?? 'belum terbaca'), low: i.coverDays !== null && i.coverDays < LOW_COVER_DAYS }]
      : [];
  });
}

// ---- lab tests: Q-01 ----

export type LabKind = 'FISIK_MIKRO' | 'ECOLI' | 'KIMIA' | 'LENGKAP';
export type LabTest = { kind: string; takenOn: string | null; result: 'PASS' | 'FAIL' | null; labName: string | null; dueOn: string | null };

export function labOf(q01: Answer | null | undefined): Map<string, LabTest[]> | null {
  const list = byDepot(q01);
  if (!list) return null;
  return new Map(
    list.map((d) => [
      d.depotId as string,
      (Array.isArray(d.tests) ? d.tests : []).flatMap((t) => {
        const o = obj(t);
        if (!o || !str(o.kind)) return [];
        const l = obj(o.latest);
        const result = l?.result === 'PASS' || l?.result === 'FAIL' ? l.result : null;
        return [{ kind: o.kind as string, takenOn: str(l?.takenOn), result, labName: str(l?.labName), dueOn: str(o.dueOn) }];
      }),
    ]),
  );
}

/** What failed, in words: "coliform" for the E. coli test. */
export const KIND_TEXT: Record<string, string> = { ECOLI: 'coliform', FISIK_MIKRO: 'fisik dan mikrobiologi', KIMIA: 'kimia', LENGKAP: 'uji lengkap' };

export const daysBetween = (from: string, to: string): number => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

/** "Des 2026" */
export const monthShort = (iso: string): string => `${dayMonth(iso).split(' ')[1]} ${iso.slice(0, 4)}`;

export type LabSummary = {
  depotId: string;
  name: string;
  /** The latest test of any kind. */
  last: { takenOn: string; result: 'PASS' | 'FAIL'; kind: string } | null;
  /** A kind whose latest test failed and was not answered by a later, passed LENGKAP. */
  failed: { takenOn: string; kind: string } | null;
  /** The soonest dueOn over the kinds that have a cycle. */
  due: string | null;
};

export function labSummary(depotId: string, name: string, tests: readonly LabTest[]): LabSummary {
  const done = tests.filter((t): t is LabTest & { takenOn: string; result: 'PASS' | 'FAIL' } => t.takenOn !== null && t.result !== null);
  const newest = [...done].sort((a, b) => b.takenOn.localeCompare(a.takenOn));
  const lengkap = newest.find((t) => t.kind === 'LENGKAP' && t.result === 'PASS');
  const fail = newest.find((t) => t.result === 'FAIL' && !(lengkap && t.kind !== 'LENGKAP' && lengkap.takenOn >= t.takenOn));
  const dues = tests.flatMap((t) => (t.dueOn ? [t.dueOn] : [])).sort();
  const last = newest[0];
  return { depotId, name, last: last ? { takenOn: last.takenOn, result: last.result, kind: last.kind } : null, failed: fail ? { takenOn: fail.takenOn, kind: fail.kind } : null, due: dues[0] ?? null };
}

export type LabRow = { depotId: string; name: string; last: string; lastWarn: boolean; next: string };

/**
 * One row per depot that failed, is on hold or falls due within 7 days; the rest are counted with their next due month.
 * `waiting` = depots with an open decision about a lab retest ("Uji ulang: jalur cepat menunggu persetujuan").
 */
export function labTable(
  summaries: readonly LabSummary[],
  holds: ReadonlySet<string>,
  waiting: ReadonlySet<string>,
  today: string,
): { rows: LabRow[]; others: { count: number; next: string | null }; untested: number } {
  const soon = addDays(today, 7);
  const rows: LabRow[] = [];
  const rest: LabSummary[] = [];
  let untested = 0;
  for (const s of summaries) {
    const hold = holds.has(s.depotId);
    const dueSoon = s.due !== null && s.due <= soon;
    if (!s.failed && !hold && !dueSoon) {
      if (s.last) rest.push(s);
      else untested += 1;
      continue;
    }
    const last = s.failed ? `Gagal ${dayMonth(s.failed.takenOn)} (${KIND_TEXT[s.failed.kind] ?? s.failed.kind})` : s.last ? `${s.last.result === 'PASS' ? 'Lolos' : 'Gagal'} ${dayMonth(s.last.takenOn)}` : 'Belum pernah diuji';
    let next: string;
    if (s.failed && waiting.has(s.depotId)) next = 'Uji ulang: jalur cepat menunggu persetujuan';
    else if (dueSoon && s.due) {
      const n = daysBetween(today, s.due);
      next = n < 0 ? `Jatuh tempo ${dayMonth(s.due)}, terlambat ${-n} hari` : n === 0 ? `Jatuh tempo ${dayMonth(s.due)}, hari ini` : `Jatuh tempo ${dayMonth(s.due)}, ${n} hari lagi`;
    } else next = s.failed ? 'Uji ulang belum diajukan' : s.due ? `Jatuh tempo ${dayMonth(s.due)}` : 'Belum terjadwal';
    rows.push({ depotId: s.depotId, name: s.name, last, lastWarn: s.failed !== null, next });
  }
  // The soonest first: a failure above a due date, a due date above the rest.
  rows.sort((a, b) => Number(b.lastWarn) - Number(a.lastWarn));
  const dues = rest.flatMap((s) => (s.due ? [s.due] : [])).sort();
  return { rows, others: { count: rest.length, next: dues[0] ? monthShort(dues[0]) : null }, untested };
}

/** One depot's tests, newest first, one row per kind that was ever tested, then the kinds never tested with their due day. */
export function depotLab(tests: readonly LabTest[]): { kind: string; date: string; result: string; fail: boolean; lab: string; due: string }[] {
  const dueText = (t: LabTest) => (t.dueOn ? dayMonth(t.dueOn) : 'tidak ada siklus sendiri');
  const done = tests.filter((t) => t.takenOn !== null && t.result !== null).sort((a, b) => (b.takenOn as string).localeCompare(a.takenOn as string));
  const never = tests.filter((t) => t.takenOn === null || t.result === null);
  return [
    ...done.map((t) => ({
      kind: KIND_TEXT[t.kind] ?? t.kind,
      date: dayMonth(t.takenOn as string),
      result: t.result === 'PASS' ? 'Lolos' : `Gagal: ${KIND_TEXT[t.kind] ?? t.kind}${t.kind === 'ECOLI' ? ' terdeteksi' : ''}`,
      fail: t.result === 'FAIL',
      lab: t.labName ?? 'Tidak dicatat',
      due: dueText(t),
    })),
    ...never.map((t) => ({ kind: KIND_TEXT[t.kind] ?? t.kind, date: 'Belum pernah', result: 'Belum diuji', fail: false, lab: 'Tidak dicatat', due: dueText(t) })),
  ];
}

// ---- quality hold: Q-02 ----

export type Hold = { startedAt: number; reasonCode: string; note: string | null };

/** The depots on an active hold; a depot not in the map has none. null when Q-02 is not read. */
export function holdsOf(q02: Answer | null | undefined): Map<string, Hold> | null {
  const list = byDepot(q02);
  if (!list) return null;
  const out = new Map<string, Hold>();
  for (const d of list) {
    const h = obj(d.hold);
    const at = typeof h?.startedAt === 'string' ? Date.parse(h.startedAt) : NaN;
    if (h?.active === true && !Number.isNaN(at)) out.set(d.depotId as string, { startedAt: at, reasonCode: str(h.reasonCode) ?? 'OTHER', note: str(h.note) });
  }
  return out;
}

/** "16 Nov": the WIB day a hold began. */
export const holdDay = (h: Hold): string => dayMonth(wibDate(h.startedAt));

export const HOLD_REASON: Record<string, string> = { LAB_FAIL: 'Uji lab gagal', PERMIT: 'Izin bermasalah', COMPLAINT: 'Keluhan pelanggan', OTHER: 'Alasan lain' };

// ---- the heat grid: P-13 heatGallons ----

export const HEAT_FIRST_HOUR = 6;
export const HEAT_LAST_HOUR = 21;
export const HEAT_DAYS = ['Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab', 'Min'];
export const HEAT_HOURS = Array.from({ length: HEAT_LAST_HOUR - HEAT_FIRST_HOUR + 1 }, (_, i) => `${String(HEAT_FIRST_HOUR + i).padStart(2, '0')}.00`);

/**
 * Gallons per weekday x hour (06.00 to 21.00) as an average over the `weeks` weeks asked; null when the answer has no
 * 7 x 24 grid (the API sends null when the gallon read failed: that is not a grid of zeros).
 */
export function heatOf(a: Answer | null | undefined, weeks: number): number[][] | null {
  if (!a || a.status !== 'ok') return null;
  const grid = obj(a.value)?.heatGallons;
  if (!Array.isArray(grid) || grid.length !== 7 || !grid.every((r) => Array.isArray(r) && r.length === 24 && r.every((v) => typeof v === 'number' && Number.isFinite(v)))) return null;
  return (grid as number[][]).map((row) => row.slice(HEAT_FIRST_HOUR, HEAT_LAST_HOUR + 1).map((v) => Math.round((v / weeks) * 10) / 10));
}

// ---- C-11: regular customers who stopped ----

export type Stopped = {
  since: string;
  reason: 'hold' | 'default';
  people: number;
  lost: number;
  rows: { label: string; ordersBefore: number; before: number; after: number; lastOrderOn: string | null }[];
};

export function stoppedOf(a: Answer | null | undefined): Stopped | null {
  if (!a || a.status !== 'ok') return null;
  const v = obj(a.value);
  const rows = v?.rows;
  if (!v || !Array.isArray(rows) || typeof v.since !== 'string') return null;
  const out: Stopped['rows'] = [];
  for (const r of rows) {
    const o = obj(r);
    const [ob, b, s] = [num(o?.ordersPerWeekBefore), num(o?.gallonsPerWeekBefore), num(o?.gallonsPerWeekSince)];
    if (!o || !str(o.label) || ob === null || b === null || s === null) return null;
    out.push({ label: o.label as string, ordersBefore: ob, before: b, after: s, lastOrderOn: str(o.lastOrderOn) });
  }
  return { since: v.since, reason: v.sinceReason === 'hold' ? 'hold' : 'default', people: num(v.people) ?? out.length, lost: num(v.gallonsPerWeekLost) ?? 0, rows: out };
}

/** "sejak quality hold" or "14 hari terakhir": what the "since" date means. */
export const sinceText = (s: Stopped): string => (s.reason === 'hold' ? 'sejak quality hold' : '14 hari terakhir');
