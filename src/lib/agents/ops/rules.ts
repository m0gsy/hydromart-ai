// The rules of the three agents that check the depots every morning (Stok Depot, Kepatuhan, SDM dan Operasional). Pure:
// they take the per-depot rows of HD's read API and answer what to flag. A flag is a rule, a depot (or how many depots, when
// it is about a gap across the network), a day or a month, and a severity: never a figure of the business and never a name.
// The day or month is what makes a flag once: the same rule, depot and period is not raised again (ops_flags_once).
import { addDays, wibDate } from '@/lib/read/format';

export type OpsAgent = 'stok-depot' | 'kepatuhan' | 'sdm-ops';
export type OpsRule =
  | 'STOCK_OUT'
  | 'STOCK_LOW'
  | 'WATER_TEST_FAILED'
  | 'WATER_TEST_OVERDUE'
  | 'WATER_NEVER_TESTED'
  | 'HOLD_LONG'
  | 'PERMIT_EXPIRED'
  | 'PERMIT_EXPIRING'
  | 'PERMITS_MISSING'
  | 'FOLLOW_UP_OVERDUE'
  | 'VISIT_OVERDUE'
  | 'VISITS_NEVER'
  | 'ATTENDANCE_LOW';
export type OpsFound = { rule: OpsRule; depotId: string | null; period: string; severity: 'HIGH' | 'MEDIUM'; depots?: number };

export const HOLD_LONG_DAYS = 7;
export const PERMIT_WARN_DAYS = 30;
export const VISIT_MAX_DAYS = 30;
export const ATTENDANCE_MIN_PERCENT = 90;

export type Row = Record<string, unknown> & { depotId: string };

const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** A malformed answer throws: a scan that cannot read a figure has failed, it did not find a quiet day. */
const count = (v: unknown): number => {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) throw new Error('the read API answered something that is not a count');
  return v;
};
const dayOf = (v: unknown): string => {
  if (typeof v !== 'string' || !DAY.test(v)) throw new Error('the read API answered something that is not a day');
  return v;
};
const list = (v: unknown): Record<string, unknown>[] => {
  if (!Array.isArray(v) || v.some((x) => typeof x !== 'object' || x === null)) throw new Error('the read API answered something that is not a list');
  return v as Record<string, unknown>[];
};

/** One flag a month for a record that is missing at `n` depots: one sentence to act on, not one row per depot. */
const gap = (rule: OpsRule, n: number, month: string): OpsFound[] => (n > 0 ? [{ rule, depotId: null, period: month, severity: 'MEDIUM', depots: n }] : []);

/** S-01, once a week per depot: something is out of stock, else something is under its minimum. */
export function stockRules(rows: readonly Row[], week: string): OpsFound[] {
  return rows.flatMap((r): OpsFound[] =>
    count(r.outLines) > 0
      ? [{ rule: 'STOCK_OUT', depotId: r.depotId, period: week, severity: 'HIGH' }]
      : count(r.lowLines) > 0
        ? [{ rule: 'STOCK_LOW', depotId: r.depotId, period: week, severity: 'MEDIUM' }]
        : [],
  );
}

/** Q-01: a failed latest test, a test past its due day (only where tests are recorded at all), and the depots without any. */
export function waterRules(rows: readonly Row[], today: string): OpsFound[] {
  const month = today.slice(0, 7);
  const out: OpsFound[] = [];
  let never = 0;
  for (const r of rows) {
    const tests = list(r.tests);
    const latest = tests.flatMap((t) => (t.latest === null ? [] : list([t.latest])));
    if (latest.length === 0) {
      never += 1;
      continue;
    }
    for (const day of new Set(latest.filter((l) => l.result === 'FAIL').map((l) => dayOf(l.takenOn)))) out.push({ rule: 'WATER_TEST_FAILED', depotId: r.depotId, period: day, severity: 'HIGH' });
    if (tests.some((t) => t.dueOn !== null && dayOf(t.dueOn) < today)) out.push({ rule: 'WATER_TEST_OVERDUE', depotId: r.depotId, period: month, severity: 'MEDIUM' });
  }
  return [...out, ...gap('WATER_NEVER_TESTED', never, month)];
}

/** Q-02: a quality hold that has been active for a week or more. */
export function holdRules(rows: readonly Row[], today: string): OpsFound[] {
  return rows.flatMap((r): OpsFound[] => {
    const [hold] = list([r.hold]);
    if (hold!.active !== true) return [];
    const since = new Date(String(hold!.startedAt));
    if (Number.isNaN(since.getTime())) throw new Error('the read API answered a hold without its start');
    const day = wibDate(since);
    return addDays(day, HOLD_LONG_DAYS) <= today ? [{ rule: 'HOLD_LONG', depotId: r.depotId, period: day, severity: 'HIGH' }] : [];
  });
}

/** Q-03: a permit past its last valid day, one that ends within 30 days, and the depots without any on record. */
export function permitRules(rows: readonly Row[], today: string): OpsFound[] {
  const out: OpsFound[] = [];
  let missing = 0;
  for (const r of rows) {
    const permits = list(r.permits);
    if (permits.length === 0) missing += 1;
    for (const day of new Set(permits.map((p) => dayOf(p.validUntil)))) {
      if (day < today) out.push({ rule: 'PERMIT_EXPIRED', depotId: r.depotId, period: day, severity: 'HIGH' });
      else if (day <= addDays(today, PERMIT_WARN_DAYS)) out.push({ rule: 'PERMIT_EXPIRING', depotId: r.depotId, period: day, severity: 'MEDIUM' });
    }
  }
  return [...out, ...gap('PERMITS_MISSING', missing, today.slice(0, 7))];
}

/** V-02, once a month per depot: the last supervisor visit is more than 30 days ago; and the depots never visited. */
export function visitRules(rows: readonly Row[], month: string): OpsFound[] {
  const late = rows.filter((r) => r.days !== null && count(r.days) > VISIT_MAX_DAYS);
  return [...late.map((r): OpsFound => ({ rule: 'VISIT_OVERDUE', depotId: r.depotId, period: month, severity: 'MEDIUM' })), ...gap('VISITS_NEVER', rows.filter((r) => r.days === null).length, month)];
}

/** V-03, once a week per depot: a finding whose deadline has passed is still open. */
export function followUpRules(rows: readonly Row[], week: string): OpsFound[] {
  return rows.filter((r) => count(r.overdue) > 0).map((r) => ({ rule: 'FOLLOW_UP_OVERDUE', depotId: r.depotId, period: week, severity: 'MEDIUM' }));
}

/** H-02 of a closed month: the attendance rate of the network is under 90 %. A rate held back or not there yet says nothing. */
export function attendanceRule(value: unknown, month: string): OpsFound[] {
  const [v] = list([value]);
  const [rate] = list([v!.rate]);
  return rate!.status === 'ok' && count(rate!.value) < ATTENDANCE_MIN_PERCENT ? [{ rule: 'ATTENDANCE_LOW', depotId: null, period: month, severity: 'MEDIUM' }] : [];
}
