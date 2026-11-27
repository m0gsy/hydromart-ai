// AREA-5: typed guards over the hydromart area answers (R-01 served demand, R-02 unserved demand,
// B-01..B-03 prospects). A shape this app does not expect is null (shown as "belum ada data"),
// never a throw and never a guess. Held cells (value null, flag "kurang dari 3") stay held.
import type { Outcome } from '@/lib/read/client';
import type { View } from '@/lib/read/status';
import type { Answer } from '@/lib/read/types';

export type SrcCell = { held: boolean; n: Record<string, number | null> };
export type Parsed = {
  cells: Map<string, SrcCell>;
  /** The envelope's total (never a sum of published cells); null when withheld. */
  total: number | null;
  /** B-01..B-03 only: the "di luar area depot" bucket, for network callers. */
  opportunity: { held: boolean; total: number | null } | null;
};
/** One source of the page: its cells, or why there are none. */
export type Src = { data: Parsed | null; note: string | null };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const numOrNull = (v: unknown): number | null | undefined => (v === null || v === undefined ? null : typeof v === 'number' && Number.isFinite(v) ? v : undefined);

/** `primary` is the field whose null marks a held cell. */
export function parseCells(a: Answer | null, primary: string, fields: readonly string[]): Parsed | null {
  if (!a || a.status !== 'ok' || !isObj(a.value) || !Array.isArray(a.value.cells)) return null;
  const total = numOrNull(a.value.total);
  if (total === undefined) return null;
  const out: Parsed = { cells: new Map(), total, opportunity: null };
  for (const c of a.value.cells as unknown[]) {
    if (!isObj(c) || (c.id !== null && typeof c.id !== 'string')) return null;
    const n: Record<string, number | null> = {};
    for (const f of fields) {
      const v = numOrNull(c[f]);
      if (v === undefined) return null;
      n[f] = v;
    }
    const held = n[primary] === null;
    if (c.opportunity === true) out.opportunity = { held, total: n[primary] ?? null };
    else if (c.id !== null) out.cells.set(c.id, { held, n });
  }
  return out;
}

const reasonOf = (s: { reason?: unknown }) => (typeof s.reason === 'string' ? s.reason : '');

/** A source in its state: cells when the answer is usable, else the sentence to print under the table. */
export function srcOf(view: View<Answer>, primary: string, fields: readonly string[]): Src {
  const s = view.status;
  if (view.data) {
    const data = parseCells(view.data, primary, fields);
    if (!data) return { data: null, note: 'belum ada data: jawaban tidak terbaca' };
    return { data, note: s.state === 'stale' ? s.label : null };
  }
  if (s.state === 'hidden') return { data: null, note: `ditahan: ${reasonOf(s) || 'demi privasi'}` };
  if (s.state === 'denied') return { data: null, note: reasonOf(s) || 'tidak boleh dibaca' };
  if (s.state === 'empty') return { data: null, note: `belum ada data. ${reasonOf(s)}`.trim() };
  return { data: null, note: 'belum ada data' };
}

const SCOPED_REASON = 'Permintaan yang belum terlayani tidak melekat';

const heldReason = (o: Outcome<Answer>): string | null => (o.kind === 'ok' && o.data.status === 'ditahan' ? (o.data.reason ?? '') : null);

/**
 * Whether the caller reads every depot, from the R-02 answer already asked. R-02 checks the
 * network rule first, so a scoped caller always gets the scoped reason; belum_ada only reaches a
 * network caller. Anything unclear (trouble, no reason) is "no": less is shown, never more.
 */
export function networkWide(o: Outcome<Answer>): boolean {
  if (o.kind !== 'ok') return false;
  if (o.data.status !== 'ditahan') return true;
  const reason = heldReason(o) ?? '';
  return reason !== '' && !reason.startsWith(SCOPED_REASON);
}

/** R-02 said so: the caller is a depot-level one (positively known, not just unreadable). */
export const scopedByR02 = (o: Outcome<Answer>): boolean => (heldReason(o) ?? '').startsWith(SCOPED_REASON);

/** What a cell id shows for one field of a source. */
export type Hm = { kind: 'value'; v: number } | { kind: 'held' } | { kind: 'none' };

/** Absent from an ok answer is 0 (hydromart lists only cells with people); no usable source is "belum ada data". */
export function pick(src: Src, id: string, field: string): Hm {
  if (!src.data) return { kind: 'none' };
  const c = src.data.cells.get(id);
  if (!c) return { kind: 'value', v: 0 };
  const v = c.n[field];
  return c.held || v === null || v === undefined ? { kind: 'held' } : { kind: 'value', v };
}
