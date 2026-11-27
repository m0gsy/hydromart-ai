import type { Group } from '@/lib/access-request/target';
import { addDays, dayMonth, lastSettledMonth, monthLabel, wibDate } from '@/lib/read/format';
import { type Depot, Run, yesterdayOf } from '@/lib/read/load';
import type { View } from '@/lib/read/status';
import type { Answer, Period } from '@/lib/read/types';

import type { AssistantId } from './registry';

/**
 * AI-21: what the assistants read, always as the signed-in person (their token, HD fences by depot
 * scope and the legal-entity matrix). A 403 is `denied`, a failed call a trouble view; a metric HD
 * does not have yet (the visits group, until the HD PR) is `belum_ada`, never a failure.
 */
const BASE = '/dashboard/api/v1/ai/read';
const PATHS = { P: 'money', U: 'money', L: 'money', H: 'hr', V: 'visits', T: 'targets' } as const;
const GROUP: Record<string, Group | undefined> = { money: 'money', hr: 'hr', visits: undefined, targets: 'money' };
const ASKING: Record<string, string> = { money: 'data keuangan', hr: 'data SDM', visits: 'data kunjungan supervisor', targets: 'target omzet' };

export type Per = 'mtd' | 'last' | 'settled' | 'beforeSettled' | 'today' | 'days7' | 'days30';
export type Spec = { id: string; per: Per; split?: boolean };
const S = (id: string, per: Per, split = false): Spec => ({ id, per, split });

/** Every metric each assistant's page reads, by snapshot key (`.prev` = the month before). */
export const SPECS: Record<AssistantId, Record<string, Spec>> = {
  supervisor: {
    'V-01': S('V-01', 'mtd', true),
    'V-02': S('V-02', 'today', true),
    'V-03': S('V-03', 'today', true),
    'V-04': S('V-04', 'days30', true),
    'T-01': S('T-01', 'mtd', true),
    'U-04': S('U-04', 'days7', true),
  },
  keuangan: {
    'P-03': S('P-03', 'mtd'),
    'P-02': S('P-02', 'mtd'),
    'U-02': S('U-02', 'mtd', true),
    'U-04': S('U-04', 'mtd', true),
    'U-05': S('U-05', 'mtd'),
    'L-06': S('L-06', 'mtd'),
    'L-07': S('L-07', 'mtd'),
    'L-08': S('L-08', 'mtd'),
    'L-09': S('L-09', 'mtd'),
    'L-06.prev': S('L-06', 'last'),
    'L-07.prev': S('L-07', 'last'),
    'L-08.prev': S('L-08', 'last'),
  },
  sdm: {
    'H-01': S('H-01', 'today'),
    'H-02': S('H-02', 'settled'),
    'H-02.prev': S('H-02', 'beforeSettled'),
    'H-07': S('H-07', 'last'),
  },
};

/** The query of a period, as the read API takes it (a whole month by any day of it, or a range). */
export function periodParams(per: Per, today: string): Record<string, string> {
  const month = (date: string) => ({ period: 'month', date });
  switch (per) {
    case 'mtd':
      return month(today);
    case 'last':
      return month(addDays(`${today.slice(0, 8)}01`, -1));
    case 'settled':
      return month(lastSettledMonth(today));
    case 'beforeSettled':
      return month(addDays(lastSettledMonth(today), -1));
    case 'today':
      return { period: 'day', date: today };
    case 'days7':
      return { from: addDays(today, -6), to: today };
    case 'days30':
      return { from: addDays(today, -29), to: today };
  }
}

/** "November 2026", "27 Nov 2026" or "21 Nov sampai 27 Nov 2026": the period an answer really covered. */
export function periodText(p: Period): string {
  if (p.unit === 'month') return monthLabel(p.from);
  if (p.from === p.to) return `${dayMonth(p.from)} ${p.from.slice(0, 4)}`;
  return `${dayMonth(p.from)} sampai ${dayMonth(p.to)} ${p.to.slice(0, 4)}`;
}

export type Got = { key: string; spec: Spec; view: View<Answer> };
export type Gots = Record<string, Got>;

/** The metrics of `keys` (all of the assistant's when null), read in parallel. */
export async function readSpecs(run: Run, id: AssistantId, keys: readonly string[] | null = null): Promise<Gots> {
  const today = wibDate(run.now);
  const all = SPECS[id];
  const chosen = (keys ?? Object.keys(all)).filter((k) => Object.hasOwn(all, k));
  const got = await Promise.all(
    chosen.map(async (key): Promise<Got> => {
      const spec = all[key]!;
      const group = PATHS[spec.id[0] as keyof typeof PATHS];
      const params = { metric: spec.id, ...periodParams(spec.per, today), ...(spec.split ? { split: 'depot' } : {}) };
      let o = await run.answer(`${ASKING[group]} (${spec.id})`, `${BASE}/${group}`, params);
      // The visits group is not in the API until the HD PR: its 404 is "not there yet", not an outage.
      if (group === 'visits' && o.kind === 'trouble' && o.why === 'jawaban') {
        o = {
          kind: 'ok',
          data: { metricId: spec.id, period: { unit: 'day', from: today, to: today }, scope: { depotIds: [], legalEntityIds: [] }, value: null, status: 'belum_ada', unit: '', asOf: new Date(run.now).toISOString(), reason: 'Data kunjungan belum tersedia.' },
        };
      }
      return { key, spec, view: run.view(o, ASKING[group]!, GROUP[group] as Group) };
    }),
  );
  return Object.fromEntries(got.map((g) => [g.key, g]));
}

export type Snapshot = { today: string; depots: Depot[]; legalEntityIds: string[]; gots: Gots };

/** The scope (named depots, legal entities) and the metrics, in one round. */
export async function loadSnapshot(run: Run, id: AssistantId, keys: readonly string[] | null = null): Promise<Snapshot> {
  const [scope, gots] = await Promise.all([run.scope(yesterdayOf(run.now)), readSpecs(run, id, keys)]);
  return { today: wibDate(run.now), depots: scope.depots, legalEntityIds: [...new Set(scope.view.data?.scope.legalEntityIds.map((e) => e.toLowerCase()) ?? [])], gots };
}

/** What a metric that cannot be shown says, in the words of its state; never a number. */
export function whyNot(g: Got): string {
  const s = g.view.status;
  const reason = 'reason' in s && typeof s.reason === 'string' ? s.reason : 'tidak bisa dibaca sekarang';
  return reason;
}

/** The answer when there is one to use (normal, stale or partial states), else null. */
export const dataOf = (g: Got | undefined): Answer | null => g?.view.data ?? null;

/** "Sumber: U-04, P-03, November 2026": written by the app from what it really read, never by the model. */
export function citation(gots: readonly Got[]): string {
  const by = new Map<string, string[]>();
  for (const g of gots) {
    const a = g.view.data;
    if (!a) continue;
    const when = periodText(a.period);
    by.set(when, [...(by.get(when) ?? []), g.spec.id]);
  }
  if (by.size === 0) return '';
  return `Sumber: ${[...by].map(([when, ids]) => `${[...new Set(ids)].join(', ')}, ${when}`).join('; ')}`;
}
