// What each page reads from the API, and in how many calls (per page load, all in parallel):
//   Liga        7  scope 1, omzet x 5, omzet target 1.
// Ringkasan and Depot read per block through lib/ringkasan/reads.ts (shared per page with Run.memo).
// A day that has ended is reused for 5 minutes (client.ts), so a tour of the pages repeats little.
// Nothing here is cached except the last-good answer a failed call falls back to (client.ts).
import { redirect } from 'next/navigation';

import { authConfig } from '@/lib/auth/config';
import type { Session } from '@/lib/auth/session';

import { createReader, type Outcome, type Reader, type Trouble } from './client';
import { addDays, wibDate } from './format';
import { comparisonDays, isRunningMonth, monthShare, splitOf, targetsOf, type Split, type Targets } from './league';
import type { Group } from '@/lib/access-request/target';
import { answerView, plainView, type Ctx, type View } from './status';
import { isPending, type Answer, type PendingApprovals } from './types';

const BASE = '/dashboard/api/v1';
export const PATHS = { P: `${BASE}/ai/read/money`, G: `${BASE}/ai/read/gallons`, C: `${BASE}/ai/read/customers`, T: `${BASE}/ai/read/targets` } as const;
/** The stock group: S-01, S-07 and the lab and hold answers (Q-01, Q-02), all about now. */
export const STOCK_PATH = `${BASE}/ai/read/stock`;
export const SCOPE_PATH = `${BASE}/ai/read/scope`;
export const APPROVALS_PATH = `${BASE}/dashboard/pending-approvals`;

/** The metrics of the three money and gallon cards, as the people of the business say them. */
export const METRICS = {
  'P-01': { name: 'omzet', path: PATHS.P, group: 'money' },
  'P-07': { name: 'pesanan', path: PATHS.P, group: 'money' },
  'G-01': { name: 'galon terjual', path: PATHS.G, group: 'gallons' },
} as const;
export type SplitMetric = keyof typeof METRICS;

export type Series = {
  metric: SplitMetric;
  /** Yesterday, in its state. */
  view: View<Answer>;
  split: Split | null;
  /** The four same weekdays back (one to four weeks); null where that day has no answer. */
  past: (Split | null)[];
  /** Omzet only: each depot's month-to-date percent of its T-01 target; null where the target answer is not usable. */
  targets: Targets | null;
  /** Omzet only: how much of the target's month has gone by (see monthShare); null = target not used yet. */
  targetShare: number | null;
  /** Omzet only: the targets could not be read (down or held), so every depot is on "% dari biasanya". */
  targetsDown: boolean;
};

export type Depot = { depotId: string; name: string };

/** One page load: the reader, the clock, and what went wrong on the way. */
export class Run {
  /** What could not be read (the API in trouble), for the banner. */
  readonly troubles = new Set<string>();
  readonly asOfs: number[] = [];
  /** One read shared by the blocks of a page: each block asks, the first one reads. */
  private readonly memos = new Map<string, Promise<unknown>>();
  /** The first trouble this load met, and when: the banner is about this load, not the process. */
  firstTrouble: { why: Trouble; at: number } | null = null;
  readonly ctx: Omit<Ctx, 'asking'>;
  constructor(
    private reader: Reader,
    readonly now: number,
    role: string,
    private here: string,
  ) {
    this.ctx = { now, role, here };
  }

  memo<T>(key: string, make: () => Promise<T>): Promise<T> {
    if (!this.memos.has(key)) this.memos.set(key, make());
    return this.memos.get(key) as Promise<T>;
  }

  private check<T>(what: string, o: Outcome<T>): Outcome<T> {
    // 401: the token is no good. Round the sign-in again, as every page's session check does.
    // The route remembers a first try for a minute and then stops, so a token the API keeps
    // refusing cannot loop through hydromart-digital for ever.
    if (o.kind === 'expired') redirect(`/masuk/ulang?${new URLSearchParams({ next: this.here })}`);
    if (o.kind === 'cached' || o.kind === 'trouble') {
      this.troubles.add(what);
      this.firstTrouble ??= { why: o.why, at: Date.now() };
    }
    return o;
  }

  async answer(what: string, path: string, params: Record<string, string>): Promise<Outcome<Answer>> {
    return this.check(what, await this.reader.answer(path, params));
  }

  view(o: Outcome<Answer>, asking: string, group: Group): View<Answer> {
    const v = answerView(o, { ...this.ctx, asking, group });
    if (v.asOf !== null) this.asOfs.push(v.asOf);
    return v;
  }

  async pending(): Promise<View<PendingApprovals>> {
    const o = this.check('persetujuan yang menunggu', await this.reader.get(APPROVALS_PATH, { items: '10' }, isPending));
    return plainView(o, { ...this.ctx, asking: 'persetujuan yang menunggu Anda' });
  }

  /** A metric split by depot for a day and the four same weekdays before it. */
  async series(metric: SplitMetric, day: string): Promise<Series> {
    const { name, path, group } = METRICS[metric];
    const days = [day, ...comparisonDays(day)];
    // Omzet's league also wants the month's target, in the same parallel round (one call, split by depot).
    const [first, ...more] = await Promise.all([
      ...days.map((date) => this.answer(`${name} (${metric})`, path, { metric, period: 'day', date, split: 'depot' })),
      ...(metric === 'P-01' ? [this.answer('target omzet (T-01)', PATHS.T, { metric: 'T-01', period: 'month', date: day, split: 'depot' })] : []),
    ]);
    const rest = more.slice(0, days.length - 1);
    const t = metric === 'P-01' ? more[days.length - 1] : undefined;
    // A remembered answer for a month still running is stale for a pace: only a closed month's may stand.
    const ta = t && (t.kind === 'ok' || (t.kind === 'cached' && !isRunningMonth(day, this.now))) ? t.data : null;
    const targets = targetsOf(ta);
    const view = this.view(first as Outcome<Answer>, `${name} per depot`, group);
    return {
      metric,
      view,
      split: splitOf(view.data),
      past: rest.map((o) => splitOf(o.kind === 'ok' || o.kind === 'cached' ? o.data : null)),
      targets,
      targetShare: monthShare(day, this.now),
      // belum_ada is an answer ("no target set anywhere"), not a failure.
      targetsDown: metric === 'P-01' && targets === null && ta?.status !== 'belum_ada',
    };
  }

  /** The depots the person may read on `day`, named. */
  async scope(day: string): Promise<{ view: View<Answer>; depots: Depot[] }> {
    const view = this.view(await this.answer('daftar depot', SCOPE_PATH, { period: 'day', date: day }), 'daftar depot', 'scope');
    return { view, depots: depotsOf(view.data) };
  }

  /** Oldest "data per" among the answers shown: the honest one for the whole page. */
  get dataAt(): number {
    return this.asOfs.length > 0 ? Math.min(...this.asOfs) : this.now;
  }
}

/** Display names, each unique: two depots with one name get their code after it. */
export function depotsOf(scope: Answer | null): Depot[] {
  const list = scope?.status === 'ok' ? (scope.depots ?? []) : [];
  const named = list.map((d) => ({ depotId: d.depotId, name: d.label ?? d.code ?? `Depot ${d.depotId.slice(0, 8)}`, code: d.code }));
  return named.map(({ depotId, name, code }) => ({
    depotId,
    name: named.filter((o) => o.name === name).length > 1 && code ? `${name} (${code})` : name,
  }));
}

/** The reader for this person, or a redirect to the "not set up" page when the addresses are missing. */
export function readerFor(session: Session, fetchImpl?: typeof fetch): { reader: Reader; webOrigin: string } {
  const cfg = authConfig();
  if (!cfg) redirect('/masuk/gagal?alasan=setelan');
  return {
    reader: createReader({ apiUrl: cfg.apiUrl, token: session.token, tokenId: session.exp, account: `${session.sub}|${session.role}|${session.depotId ?? ''}`, fetchImpl }),
    webOrigin: cfg.webOrigin,
  };
}

/** Yesterday in WIB. */
export const yesterdayOf = (now: number) => addDays(wibDate(now), -1);

export async function loadLeague(run: Run) {
  const day = yesterdayOf(run.now);
  const [scope, omzet] = await Promise.all([run.scope(day), run.series('P-01', day)]);
  return { day, scope, omzet };
}
